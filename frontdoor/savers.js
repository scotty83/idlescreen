import { clockFaceHtml, dialSvg } from '../site/js/clockfaces.js';
import { stripData, stripHtml } from '../site/js/ambient.js';
import { captionHtml, placeCaption } from '../site/js/imageshow.js';
import { imageFit, TRAIN_SOURCES } from '../site/js/config.js';
import lake from './images/lake.webp';
import aurora from './images/aurora.webp';
import fuji from './images/fuji.webp';
import norway from './images/norway.webp';
import ride from './images/norway.mp4';

// Local pictures and a recording of the app's oak cabin on a snowy night.
// The homepage can show the ride even on devices without WebGL.
const options = [
  { source: 'worldclocks', label: 'World clocks', legend: 'Accelerated time' },
  {
    source: 'clockrow',
    label: 'Clock + world times',
    short: 'Clock + cities',
    legend: 'Local time',
    image: lake,
    description: 'See local time above the cities you follow in World Clock.',
  },
  {
    source: 'art',
    label: 'Art',
    image: fuji,
    art: ORBIT_ART,
    description: 'Watch a slideshow of works from museum collections around the world.',
  },
  {
    source: 'landscapes',
    label: 'Landscapes',
    image: aurora,
    alt: 'Northern lights over snowy mountains',
    description: 'Choose a landscape slideshow or use your own photos from iCloud or Google Drive.',
  },
  {
    source: 'trainnorway',
    label: TRAIN_SOURCES.trainnorway.label,
    short: 'Train window',
    legend: 'Recorded ride',
    image: norway,
    clip: ride,
    alt: 'A lamp-lit oak train car overlooking a snowy fjord under the northern lights',
    description: 'Watch snowy villages glide past your window under the northern lights.',
  },
];
const $ = (id) => document.getElementById(id);

export function setupSavers(cfg, sample, paused, onSelect) {
  const rail = $('saverChoices'),
    stage = $('saverStage'),
    dialog = $('saverDialog'),
    board = $('saverBoard');
  const intro = $('quietIntro');
  const detail = document.createElement('div');
  detail.id = 'saverDetail';
  detail.innerHTML = '<h2></h2><p></p>';
  detail.hidden = true;
  stage.before(detail);
  let index = 0;
  const choices = options.map(({ source, label, short }, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', i === 0);
    button.setAttribute('aria-label', label);
    const thumb = document.createElement('span');
    thumb.className = 'saverThumb';
    thumb.setAttribute('aria-hidden', 'true');
    if (source === 'worldclocks') thumb.innerHTML = dialSvg(8, 10) + dialSvg(11, 10) + dialSvg(16, 10);
    if (source === 'clockrow') {
      thumb.classList.add('miniClock');
      thumb.dataset.source = source;
    }
    button.append(thumb);
    const name = document.createElement('span');
    name.textContent = label;
    button.append(name);
    if (short) {
      name.className = 'longName';
      const small = document.createElement('span');
      small.className = 'shortName';
      small.textContent = short;
      button.append(small);
    }
    button.onclick = () => select(i);
    rail.append(button);
    return button;
  });

  // Render the real board surface at its logical dimensions. The Orbit
  // animation and accelerated hands are confined to the introductory scene.
  const weather = stripData(sample, { ...cfg, widgets: ['weather'] });
  let video;
  function syncMotion() {
    if (!video) return;
    if (paused() || document.hidden) {
      video.pause();
    } else if (video.paused && !video.error) {
      if (!video.src) video.src = options[index].clip;
      video.play().catch(() => {}); // Autoplay can be blocked. Keep the poster.
    }
  }
  document.addEventListener('visibilitychange', syncMotion);
  function update(host, now) {
    const { source } = options[index];
    const face = host.querySelector('.clockface');
    if (face) face.innerHTML = clockFaceHtml(source, cfg, now);
    const strip = host.querySelector('.strip');
    if (strip) strip.innerHTML = stripHtml(weather, now, { clock24: cfg.clock24 });
  }
  function render(host) {
    const { source, image, art, alt, clip } = options[index];
    const scene = document.createElement('div');
    scene.className = 'saverSurface';
    if (clip) {
      video = document.createElement('video');
      video.muted = video.loop = video.playsInline = true;
      video.poster = image;
      video.setAttribute('aria-label', alt);
      scene.append(video);
    } else if (source === 'art' || source === 'landscapes') {
      const photo = new Image();
      photo.alt = art?.title || alt;
      photo.style.objectFit = imageFit(source);
      scene.append(photo);
      if (art) {
        const caption = document.createElement('div');
        caption.className = 'slide-caption';
        caption.innerHTML = captionHtml(art);
        scene.append(caption);
        photo.onload = () => {
          if (scene.isConnected) placeCaption(caption, scene, photo.naturalWidth, photo.naturalHeight);
        };
      }
      photo.src = image;
      const strip = document.createElement('div');
      strip.className = 'strip';
      scene.append(strip);
    } else {
      if (image) {
        scene.classList.add('ss-preview', 'ss-backdrop');
        const backdrop = document.createElement('div');
        backdrop.className = 'backdrop';
        backdrop.style.backgroundImage = 'url("' + image + '")';
        scene.append(backdrop);
      }
      const face = document.createElement('div');
      face.className = 'clockface';
      scene.append(face);
    }
    host.replaceChildren(scene);
    update(host, new Date());
  }
  function select(i) {
    if (i === index) return;
    video?.pause();
    video = null;
    index = i;
    choices.forEach((button, j) => button.setAttribute('aria-pressed', i === j));
    intro.hidden = i !== 0;
    stage.hidden = i === 0;
    detail.hidden = i === 0;
    if (i === 0) stage.replaceChildren();
    else {
      detail.firstChild.textContent = options[i].label;
      detail.lastChild.textContent = options[i].description;
      render(stage);
    }
    const active = i === 0 ? intro : stage;
    if (!paused())
      active.animate(
        [
          { opacity: 0, scale: '.975' },
          { opacity: 1, scale: '1' },
        ],
        { duration: 480, easing: 'cubic-bezier(.22,.65,.3,1)' },
      );
    onSelect();
  }
  function expand() {
    dialog.setAttribute('aria-label', options[index].label + ' screensaver preview');
    dialog.showModal();
    fitBoard();
    // Keep the same playback position when entering and leaving full screen.
    if (video) board.append(stage.firstChild);
    else render(board);
  }
  $('saverExpand').onclick = stage.onclick = $('cities').onclick = expand;
  dialog.onclick = () => dialog.close();
  dialog.onclose = () => {
    if (dialog.open) return;
    if (video && board.contains(video)) stage.append(board.firstChild);
    else board.replaceChildren();
  };
  function fitBoard() {
    if (dialog.open)
      board.style.setProperty('--saverZoom', Math.min(board.clientWidth / 1920, board.clientHeight / 1040));
  }
  new ResizeObserver(fitBoard).observe(board);
  // Digital clocks follow wall time, just as the app does. Only refresh on a
  // minute boundary, even if the landing page's decorative motion is paused.
  function minute() {
    const now = new Date();
    if (!stage.hidden) update(stage, now);
    if (dialog.open) update(board, now);
    for (const thumb of rail.querySelectorAll('.miniClock')) {
      thumb.innerHTML = clockFaceHtml(thumb.dataset.source, cfg, now);
    }
    setTimeout(minute, 60080 - (Date.now() % 60000));
  }
  minute();
  // Start fetching the large photos as the visitor leaves the dashboard.
  let prepared = false;
  return {
    syncMotion,
    prepare() {
      if (prepared) return;
      prepared = true;
      options.forEach(({ image }, i) => {
        if (image) choices[i].firstChild.style.backgroundImage = 'url("' + image + '")';
      });
    },
    isWorld: () => index === 0,
    isOpen: () => dialog.open,
    legend: () => 'Screensaver preview · ' + (options[index].legend ?? 'Sample data'),
  };
}
