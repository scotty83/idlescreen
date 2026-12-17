// What a Save button does when the board cannot save.
//
// store.js's applyConfig throws when the write did not happen (storage full
// even after the widget caches were dropped, or not there at all). Settings'
// Save and the layout editor's Done both let that go nowhere: Settings sat
// there as if the tap had missed, and the editor had already closed, taking the
// new layout with it. Both buttons run through here now, so a failed save says
// so right above the button, the button offers another try, and whatever was
// being edited stays on screen until a save works.

export const SAVE_FAILED = "Couldn't save. Your changes are still here.";
// A retry that fails again within a millisecond looks like a tap that missed,
// so the message goes away for this long before the next attempt.
export const RETRY_PAUSE_MS = 400;

// Ties a button to its failure message, and returns the function that runs a
// save through it. `save` either finishes or throws; the result is true only
// when it finished.
export function saveButton(button) {
  let line = null; // the message, from the first failure on
  let busy = false;
  return async function attempt(save) {
    if (busy) return false;
    busy = true;
    try {
      if (line) {
        line.style.visibility = 'hidden'; // keeps its room, so nothing jumps
        await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS));
        // Cancelled during the pause: nobody is asking for this save any more.
        if (!button.isConnected) return false;
      }
      await save();
      return true;
    } catch (err) {
      console.error('[signage] save failed', err);
      if (!button.isConnected) return false;
      line?.remove(); // a fresh one, so a screen reader says it again
      line = document.createElement('p');
      line.className = 'savefail';
      line.setAttribute('role', 'alert');
      line.textContent = SAVE_FAILED;
      button.before(line);
      button.textContent = 'Try again';
      return false;
    } finally {
      busy = false;
    }
  };
}
