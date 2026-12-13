/**
 * Loads the face-presence model used by exam proctoring, only where it is needed.
 *
 * These scripts used to sit in index.html and block first render on every page. The exam
 * still reads the model from `window.blazeface` exactly as before; it simply arrives when
 * the assessment page mounts instead of on the landing page. Same URLs, same SRI hashes.
 */
const SCRIPTS = [
  {
    src: 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0',
    integrity: 'sha384-vE8hbVJ4lezako5rlvE7bY0BVzWlFhZncPlckrqNwcUQpVtgbENTgZ8TBbnPjZre',
  },
  {
    src: 'https://cdn.jsdelivr.net/npm/@tensorflow-models/blazeface@0.0.7',
    integrity: 'sha384-pmFVRqTsqHmtuLJVyzlEVoLnr2CAevVBYX7slpnjib4g66wM8zJV8i/0EL6U2PIk',
  },
];

let loading: Promise<void> | null = null;

function loadScript({ src, integrity }: { src: string; integrity: string }): Promise<void> {
  const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
  if (existing?.dataset.loaded === 'true') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = existing ?? document.createElement('script');
    script.addEventListener('load', () => { script.dataset.loaded = 'true'; resolve(); }, { once: true });
    script.addEventListener('error', () => reject(new Error(`Could not load ${src}`)), { once: true });
    if (!existing) {
      script.src = src;
      script.integrity = integrity;
      script.crossOrigin = 'anonymous';
      script.async = false; // BlazeFace needs TensorFlow.js first.
      document.head.appendChild(script);
    }
  });
}

/** Starts loading the proctoring model scripts once; later calls share the same promise. */
export function loadProctorModels(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  if ((window as unknown as { blazeface?: unknown }).blazeface) return Promise.resolve();
  loading ??= SCRIPTS.reduce<Promise<void>>((chain, script) => chain.then(() => loadScript(script)), Promise.resolve())
    .catch(error => { loading = null; throw error; });
  return loading;
}
