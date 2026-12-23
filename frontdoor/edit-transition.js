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
const rect = ({ x, y, width, height }) => ({
  transform: 'translate(' + x + 'px,' + y + 'px)',
  width: width + 'px',
  height: height + 'px',
});
const shrink = (box, scale) => ({ ...box, transform: box.transform + ' scale(' + scale + ')', opacity: 0 });

export function playEdit({ cfg, from, to, mobile, name, panels, title, mount, done }) {
  const { left, top, scale, height } = to;
  const old = makeStage(cfg, from.grid),
    stage = makeStage(cfg, to.grid);
  const layer = document.createElement('div');
  layer.id = 'editPreview';
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  layer.style.transform =
    'translate(' + left + 'px,' + top + 'px) scale(' + scale + ')';
  stage.style.height = height + 'px';
  layer.innerHTML =
    '<div class="layoutHeading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m4 15 12-12 5 5-12 12-6 1zM13 6l5 5"/></svg>Edit layout<span></span></div>';
  layer.querySelector('span').textContent = name;
  layer.append(stage);
  panels.after(layer);

  const oldRects = new Map(from.grid.map((r, i) => [r.id, rect(from.boxes[i])]));
  const newRects = new Map(to.grid.map((r, i) => [r.id, rect(to.boxes[i])]));
  if (mobile) {
    // The phone stacks variable-height cards instead of using 12 equal tracks.
    const cells = stage.querySelector('.editor__cells');
    cells.replaceChildren();
    for (const box of newRects.values()) {
      const cell = document.createElement('div');
      cell.className = 'editor__cell';
      Object.assign(cell.style, box);
      cells.append(cell);
    }
  }
  const blocks = stage.querySelector('.editor__blocks');
  const labelHold = 750;
  const holdUntil = 1435 + labelHold;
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
    const size = tile.querySelector('.edit-block__size');
    const previousSize = old.querySelector('[data-id="' + id + '"] .edit-block__size').textContent;
    if (previousSize !== size.textContent) {
      const before = document.createElement('span'),
        after = document.createElement('span');
      before.textContent = previousSize;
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

  // Keep the live dashboard out of the render tree during the edit. In
  // particular, avoid relying on overlapping opacity animations in Safari.
  let mounted = false,
    finished = false;
  function commit() {
    if (!mounted) {
      mounted = true;
      panels.hidden = false;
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
  const heading = layer.querySelector('.layoutHeading');
  const fadeOut = animate(panels, [{ opacity: 1 }, { opacity: 0 }], 190, 0, 'ease-out');
  fadeOut.onfinish = () => {
    if (!finished && !mounted) panels.hidden = true;
  };
  animate(title, [{ opacity: 1 }, { opacity: 0 }], 115, 0, 'linear');
  animate(heading, [{ opacity: 0 }, { opacity: 1 }], 135, 115);
  const hold = animate(
    layer,
    [{ opacity: 0 }, { opacity: 1, offset: 210 / holdUntil }, { opacity: 1 }],
    holdUntil,
    0,
    'linear',
  );
  hold.onfinish = () => {
    if (finished) return;
    commit();
    animate(panels, [{ opacity: 0 }, { opacity: 1 }], 260, 55, 'ease-out');
    animate(title, [{ opacity: 0 }, { opacity: 1 }], 140, 175, 'linear');
    animate(heading, [{ opacity: 1 }, { opacity: 0 }], 110, 65);
    animate(layer, [{ opacity: 1 }, { opacity: 0 }], 315, 0, 'linear').onfinish = finish;
  };
  return finish;
}
