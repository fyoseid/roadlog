export const feedbackKey = 'roadlog.feedback.v1';
export function makeFeedback(text, build, mode, id = crypto.randomUUID()) {
  text = String(text).trim();
  if (!text || text.length > 2000) throw new Error('Write 1 to 2,000 characters.');
  return {id, text, build: String(build).slice(0, 60), mode: mode === 'real' ? 'real' : 'demo'};
}
export function readFeedback(storage) {
  const rows = JSON.parse(storage.getItem(feedbackKey) ?? '[]');
  if (!Array.isArray(rows)) throw new Error('Saved feedback could not be read.');
  return rows;
}
export function saveFeedback(storage, note) {
  const rows = readFeedback(storage);
  storage.setItem(feedbackKey, JSON.stringify([note, ...rows.filter(row => row.id !== note.id)]));
}
