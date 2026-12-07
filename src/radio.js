const audioFiles = import.meta.glob('../music/**/*.{mp3,ogg,opus,wav,m4a,aac,flac,MP3,OGG,OPUS,WAV,M4A,AAC,FLAC}', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
});

export function setupRadio() {
  const panel = document.querySelector('.radio');
  const audio = panel.querySelector('audio');
  const display = panel.querySelector('.radio-track');
  const label = display.querySelector('span');
  let marquee;
  function updateMarquee() {
    marquee?.cancel();
    const overflow = label.scrollWidth - display.clientWidth + 16;
    if (overflow <= 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    marquee = label.animate([
      { transform: 'translateX(0)', offset: 0 },
      { transform: 'translateX(0)', offset: 0.13 },
      { transform: 'translateX(-' + overflow + 'px)', offset: 0.47 },
      { transform: 'translateX(-' + overflow + 'px)', offset: 0.60 },
      { transform: 'translateX(0)', offset: 1 },
    ], { duration: Math.max(6500, overflow * 85), iterations: Infinity });
  }
  new ResizeObserver(updateMarquee).observe(display);
  const play = panel.querySelector('[data-radio="play"]');
  const previous = panel.querySelector('[data-radio="previous"]');
  const next = panel.querySelector('[data-radio="next"]');
  const volume = panel.querySelector('input');
  const tracks = Object.entries(audioFiles).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  let index = 0;
  let playing = false;

  function updatePlayButton() {
    play.textContent = playing ? 'Ⅱ' : '▶';
    play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  }

  function playTrack() {
    const request = audio.play();
    playing = true;
    updatePlayButton();
    request?.catch((error) => {
      if (error.name === 'AbortError') return;
      playing = false;
      updatePlayButton();
      label.textContent = 'Cannot play track';
      updateMarquee();
    });
  }

  function selectTrack(nextIndex) {
    index = (nextIndex + tracks.length) % tracks.length;
    const [path, url] = tracks[index];
    audio.src = url;
    const name = path.split('/').at(-1).replace(/\.[^.]+$/, '');
    label.textContent = name;
    display.title = name;
    updateMarquee();
    if (playing) playTrack();
  }

  audio.volume = Number(volume.value);
  volume.addEventListener('input', () => { audio.volume = Number(volume.value); });
  if (tracks.length === 0) {
    for (const control of [play, previous, next, volume]) control.disabled = true;
    return;
  }

  selectTrack(0);
  previous.disabled = next.disabled = tracks.length < 2;
  play.addEventListener('click', () => {
    if (!playing) {
      playTrack();
      return;
    }
    playing = false;
    audio.pause();
    updatePlayButton();
  });
  previous.addEventListener('click', () => selectTrack(index - 1));
  next.addEventListener('click', () => selectTrack(index + 1));
  audio.addEventListener('ended', () => selectTrack(index + 1));
}
