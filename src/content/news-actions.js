// Keep the embedded Community snapshot and the live/cached feed on the same allowlist.
function communityAction(action) {
  return action?.type === 'release' || action?.type === 'settings';
}
function communityNews(items) {
  const news = items.filter(item => communityAction(item?.action));
  if (!news.length) throw Error('No supported bundled Community news');
  return news;
}
module.exports = {communityAction, communityNews};
