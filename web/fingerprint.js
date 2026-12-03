import {streamSha256} from './stream-sha256.js';
import {mediaMatches} from './media.js';
export const isPhoto=f=>f.type.startsWith('image/')||/\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|tiff?|dng|cr2|cr3|nef|arw|raf|orf|rw2|jxl|j2k|jp2|jpf|jpx|psd|psb|exr|hdr|ico|cur|svg|svgz|eps|tga|pcx|pnm|pbm|pgm|ppm|pam|wbmp|dds|ktx|ktx2|qoi|jfif|jpe|sr2|srf|nrw|pef|rwl|3fr|iiq|mos|mef|mrw|x3f|erf|kdc|dcr|raw)$/i.test(f.name);
export async function sha256(file){return streamSha256(file)}
export function searchText(p,albums){return [p.name,...[p.cameraMake,p.cameraModel].filter(Boolean),...p.tags,...p.albums.map(id=>albums.get(id)?.name||''),...p.sources.map(s=>s.path)].join(' ').toLocaleLowerCase()}
export function photoMatches(p,view,q,albums){if(view==='trash'? !p.trashed:p.trashed)return false;if(!mediaMatches(p,view))return false;if(view==='favorites'&&!p.favorite)return false;if(view==='unfiled'&&p.albums.length)return false;if(view.startsWith('album:')&&!p.albums.includes(view.slice(6)))return false;if(!q)return true;return searchText(p,albums).includes(q.toLocaleLowerCase())}
export function choosePrimary(members,requested){return members.includes(requested)?requested:members[0]??null}
