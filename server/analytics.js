import { Order } from './models/Order.js';

export const DEFAULT_THRESHOLD = 60;
export const SMALL_SAMPLE_LIMIT = 30;
const MAX_GROUPS = 50;

export function roundRate(numerator, denominator) {
  if (!denominator || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10; // 1 decimal place
}

export function buildBacktest(counts, threshold) {
  const flaggedAndRefused = Number(counts?.flaggedAndRefused) || 0;
  const flaggedButDelivered = Number(counts?.flaggedButDelivered) || 0;
  const missedRefusals = Number(counts?.missedRefusals) || 0;
  const passedAndDelivered = Number(counts?.passedAndDelivered) || 0;

  const flagged = flaggedAndRefused + flaggedButDelivered;
  const actuallyRefused = flaggedAndRefused + missedRefusals;
  const completed = flagged + missedRefusals + passedAndDelivered;

  return {
    threshold,
    completed,
    flagged,
    actuallyRefused,
    flaggedAndRefused,
    flaggedButDelivered,
    missedRefusals,
    passedAndDelivered,
    precision: roundRate(flaggedAndRefused, flagged),
    recall: roundRate(flaggedAndRefused, actuallyRefused),
    smallSampleWarning: completed < SMALL_SAMPLE_LIMIT,
  };
}

function formatGroups(rows, keyField) {
  return rows.map(r => {
    const completed = r.delivered + r.refused;
    return {
      [keyField]: r._id,
      total: r.total,
      pending: r.pending,
      completed,
      delivered: r.delivered,
      refused: r.refused,
      returnRate: roundRate(r.refused, completed),
    };
  });
}

function groupPipeline(fieldExpr) {
  return [
    {
      $group: {
        _id: fieldExpr,
        total: { $sum: 1 },
        pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
        delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
        refused: { $sum: { $cond: [{ $eq: ['$status', 'refused'] }, 1, 0] } },
      },
    },
    { $addFields: { completed: { $add: ['$delivered', '$refused'] } } },
    { $sort: { refused: -1, completed: -1, _id: 1 } },
    { $limit: MAX_GROUPS },
  ];
}

export async function getStoreAnalytics({ storeId, threshold = DEFAULT_THRESHOLD, payment }) {
  const match = { storeId };
  if (payment) match.payment = payment;

  const [result] = await Order.aggregate([
    { $match: match },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
              delivered: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
              refused: { $sum: { $cond: [{ $eq: ['$status', 'refused'] }, 1, 0] } },
            },
          },
        ],
        byPincode: groupPipeline('$pincode'),
        byProduct: groupPipeline({
          $cond: [
            { $or: [{ $eq: ['$product', ''] }, { $eq: ['$product', null] }] },
            '(unspecified)',
            '$product',
          ],
        }),
        backtest: [
          { $match: { status: { $in: ['delivered', 'refused'] } } },
          {
            $group: {
              _id: null,
              flaggedAndRefused: {
                $sum: {
                  $cond: [
                    { $and: [{ $gte: ['$score', threshold] }, { $eq: ['$status', 'refused'] }] },
                    1,
                    0,
                  ],
                },
              },
              flaggedButDelivered: {
                $sum: {
                  $cond: [
                    { $and: [{ $gte: ['$score', threshold] }, { $eq: ['$status', 'delivered'] }] },
                    1,
                    0,
                  ],
                },
              },
              missedRefusals: {
                $sum: {
                  $cond: [
                    { $and: [{ $lt: ['$score', threshold] }, { $eq: ['$status', 'refused'] }] },
                    1,
                    0,
                  ],
                },
              },
              passedAndDelivered: {
                $sum: {
                  $cond: [
                    { $and: [{ $lt: ['$score', threshold] }, { $eq: ['$status', 'delivered'] }] },
                    1,
                    0,
                  ],
                },
              },
            },
          },
        ],
      },
    },
  ]);

  const rawSummary = result?.summary?.[0] || { totalOrders: 0, pending: 0, delivered: 0, refused: 0 };
  const completed = rawSummary.delivered + rawSummary.refused;

  return {
    paymentFilter: payment || 'ALL',
    summary: {
      totalOrders: rawSummary.totalOrders,
      pending: rawSummary.pending,
      completed,
      delivered: rawSummary.delivered,
      refused: rawSummary.refused,
      returnRate: roundRate(rawSummary.refused, completed),
    },
    byPincode: formatGroups(result?.byPincode || [], 'pincode'),
    byProduct: formatGroups(result?.byProduct || [], 'product'),
    backtest: buildBacktest(result?.backtest?.[0], threshold),
  };
}
