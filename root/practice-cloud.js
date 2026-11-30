export const PRACTICE_URL = 'https://firelens-practice.vercel.app/';

export function isPracticePage(value) {
  try {
    const url = new URL(value);
    return url.origin === new URL(PRACTICE_URL).origin && url.pathname === '/';
  } catch {
    return false;
  }
}

export async function generateOnPracticePage(tabId, prompt, signal) {
  signal.throwIfAborted();
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active || !isPracticePage(tab.url)) throw Error('Return to the Firelens practice form to use Cloud Gemini.');
  signal.throwIfAborted();
  const [{ result } = {}] = await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN', args: [PRACTICE_URL, prompt],
    func: async (practiceUrl, text) => {
      if (location.origin !== new URL(practiceUrl).origin || location.pathname !== '/') return null;
      return typeof window.firelensPracticeGenerate === 'function'
        ? window.firelensPracticeGenerate(text)
        : { error: 'Reload the practice form, then try again.' };
    }
  });
  signal.throwIfAborted();
  if (!result?.text || result.text.length > 2500 || result.inferenceSource !== 'in_cloud') {
    throw Error(result?.error || 'Cloud Gemini did not return a cue.');
  }
  return result;
}
