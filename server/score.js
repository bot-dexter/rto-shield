// Starting weights are guesses. Tune them against real delivery outcomes.
export function scoreOrder(o = {}, history = { refused: 0, delivered: 0 }) {
  if (o.payment !== 'COD') return { score: 0, level: 'low', reasons: ['Prepaid order'] };

  const refused = Math.max(0, Number(history?.refused) || 0);
  const delivered = Math.max(0, Number(history?.delivered) || 0);
  const amount = Number(o.amount);
  const address = typeof o.address === 'string' ? o.address.trim() : '';
  const pincode = typeof o.pincode === 'string' ? o.pincode.trim() : '';

  let score = 20;
  const reasons = ['Cash on delivery'];
  const add = (points, why) => { score += points; reasons.push(why); };

  if (refused > 0) add(40, `${refused} earlier refused order(s)`);
  if (delivered > 0) add(-15, 'Has accepted delivery before');
  if (Number.isFinite(amount) && amount > 2000) add(15, 'High order value');
  if (address.length < 25) add(20, 'Address looks incomplete');
  if (!/^[1-9]\d{5}$/.test(pincode)) add(25, 'Invalid pincode');

  score = Math.max(0, Math.min(100, score));
  const level = score >= 60 ? 'high' : score >= 35 ? 'medium' : 'low';
  return { score, level, reasons };
}
