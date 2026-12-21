// Largest remainders give a one-decimal display that sums to 100.0%.
// Never stretch a missing or incomplete distribution to fill the chart.
export function shareLabels(cold, comfortable, hot) {
  const raw = [cold, comfortable, hot].map(v => v * 10);
  const sum = raw.reduce((a,b)=>a+b,0);
  if (!Number.isFinite(sum) || Math.abs(sum - 1000) > 0.01) return ['—','—','—'];
  const units = raw.map(Math.floor);
  const order = [0,1,2].sort((a,b) => (raw[b]-units[b])-(raw[a]-units[a]));
  const remainder = 1000-units.reduce((a,b)=>a+b,0);
  for (let i=0;i<remainder;i++) units[order[i]]++;
  return units.map(n=>(n/10).toFixed(1));
}
