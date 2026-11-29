// Stable album identities; parentId is optional for legacy root albums.
const parent=a=>a.parentId??null;
const fold=s=>s.trim().toLowerCase();
export function validateAlbums(rows){
 const map=new Map(),siblings=new Set();
 for(const a of rows){
  if(!a||typeof a.id!=='string'||!a.id||a.id.length>128||typeof a.name!=='string'||!a.name.trim()||a.name.length>120||map.has(a.id)|| (a.parentId!=null&&typeof a.parentId!=='string'))throw Error('Invalid album');
  map.set(a.id,a);
  const key=JSON.stringify([parent(a),fold(a.name)]);
  if(siblings.has(key))throw Error('An album with this name already exists in that folder');
  siblings.add(key);
 }
 const complete=new Set();
 for(const a of rows){
  const seen=new Set();let id=a.id;
  while(id!==null&&!complete.has(id)){
   if(seen.has(id))throw Error('An album cannot be moved into itself or a descendant');
   seen.add(id);const node=map.get(id);if(!node)throw Error('Parent album no longer exists');id=parent(node);
  }
  for(const id of seen)complete.add(id);
 }
 return map;
}
export function albumPath(map,id){
 const parts=[],seen=new Set();
 while(id!=null){if(seen.has(id)||!map.has(id))break;seen.add(id);const a=map.get(id);parts.push(a.name);id=parent(a)}
 return parts.reverse().join(' / ');
}
export function orderedAlbums(rows){
 const map=validateAlbums(rows),children=new Map();
 for(const a of rows){const key=parent(a);if(!children.has(key))children.set(key,[]);children.get(key).push(a)}
 for(const group of children.values())group.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 const result=[],stack=(children.get(null)||[]).slice().reverse().map(a=>({a,depth:0}));
 while(stack.length){const {a,depth}=stack.pop();result.push({...a,depth,path:albumPath(map,a.id)});const kids=children.get(a.id)||[];for(let i=kids.length-1;i>=0;i--)stack.push({a:kids[i],depth:depth+1})}
 return result;
}
export function albumMutation(rows,action){
 const map=validateAlbums(rows);
 if(action.type==='save'){
  const name=action.name.trim(),id=action.id,parentId=action.parentId||null;
  if(action.create?map.has(id):!map.has(id))throw Error('Album changed in another window; reopen the editor');
  if(name.includes('/'))throw Error('Use the parent folder selector to nest albums');
  const record={id,name,...(parentId?{parentId}:{})};
  map.set(id,record);validateAlbums([...map.values()]);
  return {albums:[...map.values()],removed:null};
 }
 if(action.type==='delete'){
  const a=map.get(action.id);if(!a)throw Error('Album no longer exists');
  // Promote direct children, preserving their IDs and all their memberships.
  map.delete(a.id);
  for(const child of map.values())if(parent(child)===a.id){const {parentId:_,...rest}=child;map.set(child.id,{...rest,...(parent(a)?{parentId:parent(a)}:{})})}
  validateAlbums([...map.values()]);
  return {albums:[...map.values()],removed:a.id};
 }
 throw Error('Unknown album operation');
}
export function removeAlbumMembership(photo,id){
 if(!photo.albums.includes(id)&&photo.primary!==id)return photo;
 const albums=photo.albums.filter(a=>a!==id);
 return {...photo,albums,primary:albums.includes(photo.primary)?photo.primary:albums[0]??null};
}
