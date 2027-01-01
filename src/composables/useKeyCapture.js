import { onUnmounted } from 'vue';
import { chordFromKey, chordFromMouse } from '../utils/lolKeys';

const stop = (event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
};

/**
 * Attend la prochaine touche ou le prochain bouton de souris, sans que l'application n'y réagisse.
 * Échap, un clic gauche seul ou un changement de fenêtre annule.
 */
export function useKeyCapture({ onChord, onCancel, onUnknown }) {
  let active = false;
  let swallow = false; // fin du geste capturé : relâchement, clic, menu contextuel

  const end = (chord) => {
    active = false;
    swallow = true;
    onChord(chord);
  };
  const cancel = () => {
    if (!active) return;
    active = false;
    onCancel();
  };

  const onKeydown = (event) => {
    if (!active) {
      if (swallow && event.repeat) stop(event); // touche capturée, encore enfoncée
      else swallow = false;
      return;
    }
    stop(event);
    if (event.repeat) return; // touche Entrée qui a ouvert la saisie, encore enfoncée
    if (event.key === 'Escape') return cancel();
    const chord = chordFromKey(event);
    if (chord) end(chord);
    else if (chord === undefined) onUnknown();
  };
  const onMousedown = (event) => {
    if (!active) { swallow = false; return; }
    const chord = chordFromMouse(event);
    if (!chord) return cancel();
    stop(event);
    end(chord);
  };
  const onAfter = (event) => {
    if (!swallow) return;
    stop(event);
    if (event.type === 'keyup' || event.type === 'mouseup') setTimeout(() => { swallow = false; }, 50);
  };

  // En capture, la perte de focus d'un simple bouton passe aussi par ici
  const onBlur = (event) => { if (event.target === window) cancel(); };

  const listeners = [
    ['keydown', onKeydown], ['mousedown', onMousedown], ['blur', onBlur],
    ...['keyup', 'mouseup', 'click', 'auxclick', 'contextmenu'].map(type => [type, onAfter])
  ];
  for (const [type, listener] of listeners) window.addEventListener(type, listener, true);
  onUnmounted(() => {
    for (const [type, listener] of listeners) window.removeEventListener(type, listener, true);
  });

  return { start: () => { active = true; }, cancel };
}
