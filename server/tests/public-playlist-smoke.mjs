import { proxyFetch } from '../network.mjs';
import { fetchPublicPlaylist, collectRenderers } from '../youtube.mjs';

const response = await proxyFetch('https://music.youtube.com/', { signal: AbortSignal.timeout(20000) });
if (!response.ok) throw new Error(`Official YouTube Music homepage returned HTTP ${response.status}`);
const html = await response.text();
const candidates = [...new Set([...html.matchAll(/"(?:playlistId|browseId)":"(?:VL)?((?:PL|RDCLAK5uy_)[A-Za-z0-9_-]{5,200})"/g)].map(match => match[1]))];
if (!candidates.length) {
  const apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
  const clientVersion = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/)?.[1];
  const visitorData = html.match(/"VISITOR_DATA":"([^"]+)"/)?.[1];
  const cookies = (response.headers.getSetCookie?.() || []).map(value => value.split(';')[0]).join('; ');
  const browse = await proxyFetch(`https://music.youtube.com/youtubei/v1/browse?key=${apiKey}&prettyPrint=false`, {
    method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', Origin: 'https://music.youtube.com', 'X-Origin': 'https://music.youtube.com', 'X-YouTube-Client-Name': '67', 'X-YouTube-Client-Version': clientVersion, Cookie: cookies },
    body: JSON.stringify({ context: { client: { clientName: 'WEB_REMIX', clientVersion, hl: 'ru', gl: 'US', ...(visitorData ? { visitorData } : {}) } }, browseId: 'FEmusic_explore' }),
  });
  if (browse.ok) {
    const data = await browse.json();
    for (const playlist of collectRenderers(data).playlists) if (/^(?:PL|RDCLAK5uy_)/.test(playlist.id) && !candidates.includes(playlist.id)) candidates.push(playlist.id);
  }
}
console.log('Real playlist IDs discovered in official public page:', candidates.length);
let verified = false;
for (const id of candidates.slice(0, 4)) {
  try {
    const result = await fetchPublicPlaylist(id);
    console.log(JSON.stringify({ id, tracks: result.tracks.length, playlistTitle: result.playlist?.title, firstTrack: result.tracks[0] || null }, null, 2));
    if (result.tracks.length) { verified = true; break; }
  } catch (error) { console.log(JSON.stringify({ id, error: error.message })); }
}
if (!verified) console.log('No public playlist tracks were verified in this run; private playlists require official user sign-in.');
