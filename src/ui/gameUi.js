// The game's own windows, from the page: the little the planner does to them.

/**
 * Close the game's big window when it shows the Raids tab. The game opens that window on the Raids tab after every
 * run that ends (client: onRaidInstanceEnded) and closes it at a fight's start only once per lobby
 * (_raidModalAutoClosedLobbyId), so from a lobby's second run on it stays over the game. The window is the
 * '.modal-overlay' element (shown with display 'flex'), its tabs are '#tab-<id>' with class 'active', and its × is
 * '.modal-close', whose click is the client's own close(). A window on another tab is the player's: left alone.
 * -> true when the × was clicked.
 */
export function closeRaidMenu(doc) {
  const tab = doc && doc.getElementById ? doc.getElementById('tab-raid') : null;
  if (!tab || !tab.classList || !tab.classList.contains('active')) return false;
  const win = tab.closest ? tab.closest('.modal-overlay') : null;
  if (!win || !win.style || win.style.display === 'none') return false;
  const x = win.querySelector('.modal-close');
  if (!x) return false;
  x.click();
  return true;
}
