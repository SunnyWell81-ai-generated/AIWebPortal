const LOCK_NAME = 'chromix.game';
let owned = false;
let request = null;
let release = null;

export const ownsGameLock = () => owned;

export function claimGameLock(onStatus) {
  if (request) return;
  if (!globalThis.navigator?.locks) {
    onStatus('unsupported');
    return;
  }
  const controller = new AbortController();
  request = controller;
  onStatus('waiting');
  async function hold() {
    try {
      await navigator.locks.request(LOCK_NAME, { signal: controller.signal }, async () => {
        if (controller.signal.aborted) return;
        owned = true;
        try {
          await new Promise(resolve => {
            release = resolve;
            onStatus('owned');
          });
        } finally {
          owned = false;
          release = null;
        }
      });
    } catch {
      if (request === controller && !controller.signal.aborted) onStatus('unsupported');
    } finally {
      if (request === controller) request = null;
    }
  }
  void hold();
}

export function releaseGameLock() {
  const current = request;
  request = null;
  owned = false;
  if (release) {
    const unlock = release;
    release = null;
    unlock();
  } else current?.abort();
}
