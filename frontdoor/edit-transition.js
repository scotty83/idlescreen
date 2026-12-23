import { openEditMode } from '../site/js/edit.js';

// Render offscreen and copy only the stage. No live drag handlers, tray or save
// action are attached to the animation.
function makeStage(cfg, layout) {
  const root = document.createElement('div');
  const editor = openEditMode({ ...cfg, layout }, { root });
  const stage = root.querySelector('.editor__stage').cloneNode(true);
  editor.destroy();
  for (const tile of stage.querySelectorAll('.edit-block')) {
    const size = tile.querySelector('.edit-block__size');
    size.textContent = size.textContent.split(' · ')[0];
  }
  return stage;
}

const glide = 'cubic-bezier(.22,.75,.2,1)';
const rect = ({ x, y, w, h }, pitch) => ({
  transform: 'translate(' + x * 155 + 'px,' + y * pitch + 'px)',
  width: w * 155 - 20 + 'px',
  height: h * pitch - 20 + 'px',
});
const shrink = (box, scale) => ({ ...box, transform: box.transform + ' scale(' + scale + ')', opacity: 0 });

export function playEdit({ cfg, from, to, name, panels, title, scale, top, height, mount, done }) {
  const old = makeStage(cfg, from),
    stage = makeStage(cfg, to);
  const layer = document.createElement('div');
  layer.id = 'editPreview';
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  layer.style.transform =
    'translate(' + (panels.clientWidth - 1840 * scale) / 2 + 'px,' + top + 'px) scale(' + scale + ')';
  stage.style.height = height + 'px';
  layer.innerHTML =
    '<div class="layoutHeading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m4 15 12-12 5 5-12 12-6 1zM13 6l5 5"/></svg>Edit layout<span></span></div>';
  layer.querySelector('span').textContent = name;
  layer.append(stage);
  panels.after(layer);

  const pitch = (height + 20) / 8;
  const oldRects = new Map(from.map((r) => [r.id, rect(r, pitch)]));
  const newRects = new Map(to.map((r) => [r.id, rect(r, pitch)]));
  const blocks = stage.querySelector('.editor__blocks');
  const labelHold = 750;
  const duration = 1750 + labelHold;
  const animations = [];
  const animate = (node, frames, ms, delay = 0, easing = glide) => {
    const a = node.animate(frames, { duration: ms, delay, easing, fill: 'both' });
    animations.push(a);
    return a;
  };
  // Keep the tiles at native scale so lettering and grips don't stretch when
  // a shared widget changes both its position and its footprint.
  const incoming = [...blocks.children];
  let exitIndex = 0,
    enterIndex = 0,
    moveIndex = 0;
  for (const tile of old.querySelectorAll('.edit-block')) {
    if (newRects.has(tile.dataset.id)) continue;
    const start = oldRects.get(tile.dataset.id);
    blocks.append(tile);
    animate(tile, [{ ...start, opacity: 1 }, shrink(start, 0.84)], 260, 300 + exitIndex++ * 28, 'ease-in');
  }
  for (const tile of incoming) {
    const id = tile.dataset.id;
    const start = oldRects.get(id),
      end = newRects.get(id);
    if (!start) {
      animate(tile, [shrink(end, 0.88), { ...end, opacity: 1 }], 330, 900 + enterIndex++ * 42);
      continue;
    }
    Object.assign(tile.style, end);
    if (start.transform === end.transform && start.width === end.width && start.height === end.height) continue;
    const delay = 505 + moveIndex++ * 62;
    const target = document.createElement('div');
    target.className = 'edit-placeholder';
    Object.assign(target.style, end);
    blocks.prepend(target);
    animate(
      target,
      [{ opacity: 0 }, { opacity: 1, offset: 0.38 }, { opacity: 1, offset: 0.74 }, { opacity: 0 }],
      480,
      delay + 25,
      'linear',
    );
    tile.style.zIndex = 2;
    animate(tile, [start, end], 570, delay);
    if (start.width !== end.width || start.height !== end.height) {
      const size = tile.querySelector('.edit-block__size');
      const before = document.createElement('span'),
        after = document.createElement('span');
      before.textContent = old.querySelector('[data-id="' + id + '"] .edit-block__size').textContent;
      after.textContent = size.textContent;
      size.style.display = 'grid';
      before.style.gridArea = after.style.gridArea = '1 / 1';
      size.replaceChildren(before, after);
      animate(before, [{ opacity: 1 }, { opacity: 0 }], 120, delay + 30);
      animate(after, [{ opacity: 0 }, { opacity: 1 }], 160, delay + 250);
    }
    animate(
      tile,
      [
        { borderColor: '', backgroundColor: '' },
        { borderColor: '#64b4fa', backgroundColor: '#11273b', offset: 0.24 },
        { borderColor: '#64b4fa', backgroundColor: '#11273b', offset: 0.7 },
        { borderColor: '', backgroundColor: '' },
      ],
      720,
      delay - 80,
      'linear',
    );
  }

  // Swap the live cards only after the old dashboard has faded out. Selecting
  // again, scrolling away or resizing can finish this sequence synchronously.
  let mounted = false,
    finished = false;
  function commit() {
    if (!mounted) {
      mounted = true;
      mount();
    }
  }
  function finish() {
    if (finished) return;
    finished = true;
    commit();
    for (const a of animations) a.cancel();
    layer.remove();
    panels.inert = false;
    done();
  }
  panels.inert = true;
  // Keep both fades at their original speed. Only the settled grid waits.
  const reveal = animate(
    layer,
    [
      { opacity: 0 },
      { opacity: 1, offset: 210 / duration },
      { opacity: 1, offset: 1 - 315 / duration },
      { opacity: 0 },
    ],
    duration,
    0,
    'linear',
  );
  animate(layer.querySelector('.layoutHeading'), [{ opacity: 0 }, { opacity: 1 }], 135, 115);
  animate(
    layer.querySelector('.layoutHeading'),
    [{ opacity: 1 }, { opacity: 0 }],
    110,
    duration - 250,
  ).effect.updateTiming({ fill: 'forwards' });
  animate(
    title,
    [
      { opacity: 1 },
      { opacity: 0, offset: 115 / duration },
      { opacity: 0, offset: 1 - 140 / duration },
      { opacity: 1 },
    ],
    duration,
    0,
    'linear',
  );
  animate(panels, [{ opacity: 1 }, { opacity: 0 }], 190, 0, 'ease-out').onfinish = commit;
  animate(panels, [{ opacity: 0 }, { opacity: 1 }], 260, duration - 260, 'ease-out').effect.updateTiming({
    fill: 'forwards',
  });
  reveal.onfinish = finish;
  return finish;
}
