const audioFiles = import.meta.glob('../music/**/*.{mp3,ogg,opus,wav,m4a,aac,flac,MP3,OGG,OPUS,WAV,M4A,AAC,FLAC}', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
});

export function setupRadio() {
  const panel = document.querySelector('.radio');
  const audio = panel.querySelector('audio');
  const display = panel.querySelector('.radio-track');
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
      display.textContent = 'Cannot play track';
    });
  }

  function selectTrack(nextIndex) {
    index = (nextIndex + tracks.length) % tracks.length;
    const [path, url] = tracks[index];
    audio.src = url;
    const name = path.split('/').at(-1).replace(/\.[^.]+$/, '');
    display.textContent = name;
    display.title = name;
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
