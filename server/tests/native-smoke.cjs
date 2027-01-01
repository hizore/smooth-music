const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const testDir = fs.mkdtempSync(path.join(process.env.SMOOTH_TEST_DATA_DIR || os.tmpdir(), 'smooth-native-test-'));
app.setPath('userData', testDir);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-gpu');

const result = { electron: process.versions.electron, tests: {}, limitations: { googleAccountProvided: false, fullPlaybackWithAccountVerified: false, manualOfficialLoginRequired: true } };
let youtube, playback, backend, previewWindow;
async function main() {
  await app.whenReady();
  const { YouTubeSession } = require('../../electron/youtube-session.cjs');
  const { NativePlayback } = require('../../electron/playback.cjs');
  const helpers = await import('../youtube.mjs');
  const serverApi = await import('../index.mjs');
  const presenceHelpers = await import('../presence.mjs');
  const services = serverApi.createServices({ dataDir: testDir, settingsDefaults: { rpcEnabled: false, showPaused: false, playbackSource: 'youtube' } });
  backend = await serverApi.startServer({ services, port: 0, host: '127.0.0.1', production: false });
  youtube = new YouTubeSession({ helpers });
  await youtube.ensureLoaded();
  const config = await youtube.readConfig(youtube.getPlayerWindow());
  result.tests.officialPageLoaded = Boolean(config.isMusic && config.apiKey);
  result.tests.authStatus = await youtube.getAuthStatus();
  result.tests.anonymousLibrary = await youtube.getLibrary('liked');
  result.tests.electronSearch = await youtube.search('Daft Punk Get Lucky').then(search => ({ count: search.tracks.length, playlistCount: search.playlists.length, first: search.tracks[0] || null })).catch(error => ({ error: error.message }));
  result.tests.nativeBackendSearch = await helpers.searchYouTubeMusic('Кино Группа крови').then(search => ({ count: search.tracks.length, playlistCount: search.playlists.length, first: search.tracks[0] || null })).catch(error => ({ error: error.message }));
  playback = new NativePlayback(youtube, { validatePlayback: presenceHelpers.validatePlayback, publicBaseUrl: backend.url });
  const fullTrack = { id: 'show-me-how', title: 'Show Me How', artist: 'Men I Trust', album: 'Oncle Jazz', cover: '', videoId: 'OZRYzH0Q0pU', duration: 215 };
  result.tests.fullPlaybackWithoutAccount = await playback.play(fullTrack);
  result.tests.actualFullPlayback = !result.tests.fullPlaybackWithoutAccount.error ? await playback.getPlayback() : { available: false, error: result.tests.fullPlaybackWithoutAccount.error };
  const previewTrack = { ...fullTrack, previewUrl: '/audio/show-me-how.m4a', isPreview: true };
  result.tests.previewFallback = await playback.play(previewTrack);
  const localState = await playback.getPlayback();
  previewWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required' } });
  await previewWindow.loadURL(backend.url);
  const audioResult = await previewWindow.webContents.executeJavaScript(`(async () => {
    const audio = new Audio(${JSON.stringify(localState.track.audioUrl)});
    audio.volume = 0.65;
    await Promise.race([audio.play(), new Promise((_, reject) => setTimeout(() => reject(new Error('Audio playback timed out')), 8000))]);
    await new Promise(resolve => setTimeout(resolve, 1000));
    const state = { actualDuration: audio.duration, position: audio.currentTime, isPlaying: !audio.paused && audio.readyState >= 2, isPreview: true, source: audio.currentSrc };
    audio.pause();
    state.pausedAfterPause = audio.paused;
    return state;
  })()`, true);
  result.tests.actualPreviewAudio = audioResult;
  playback.updateLocalPlayback({ track: localState.track, isPlaying: false, position: audioResult.position, duration: audioResult.actualDuration, volume: 0.65 });
  result.tests.localPlaybackBridge = await playback.getPlayback();
  const client = new presenceHelpers.DiscordIpcClient(presenceHelpers.VERIFIED_YOUTUBE_MUSIC_CLIENT_ID);
  try {
    const user = await client.connect();
    result.tests.discordIpc = { connected: true, username: user.global_name || user.username, actualPresenceSetByThisTest: false };
  } catch (error) { result.tests.discordIpc = { connected: false, error: error.message }; }
  await client.close();
  console.log(`SMOOTH_NATIVE_TEST_RESULT:${JSON.stringify(result, null, 2)}`);
  const verified = result.tests.officialPageLoaded && result.tests.authStatus.native && !result.tests.authStatus.loggedIn && Boolean(result.tests.anonymousLibrary.error) && !result.tests.previewFallback.error && audioResult.isPlaying && audioResult.actualDuration > 0 && audioResult.position > 0 && audioResult.isPreview;
  await backend.close();
  youtube.destroy(); playback.destroy(); previewWindow.destroy();
  app.exit(verified ? 0 : 2);
}
main().catch(async error => {
  console.error(`SMOOTH_NATIVE_TEST_ERROR:${error.stack || error.message}`);
  try { await backend?.close(); youtube?.destroy(); playback?.destroy(); previewWindow?.destroy(); } catch {}
  app.exit(1);
});
