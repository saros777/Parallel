/* Pure formatting helpers shared by the board, print preview and tests. */
(function(root){
 const defaults={orientation:'portrait',margin:5,font:10,fit:true,subject:true,room:true,teacher:false,group:false,className:true,banding:true,view:'classes',abbreviate:true,cancelled:false,layout:'sheet',scope:'all',preset:'portrait',schema:2};
 const presets={
  portrait:{...defaults},
  sections:{...defaults,layout:'sections',font:12,preset:'sections'},
  landscape:{...defaults,orientation:'landscape',font:9,preset:'landscape'}
 };
 function roomNumber(name){
  const text=String(name||'').trim();
  const match=text.match(/^(?:каб(?:инет)?\.?\s*№?\s*|№\s*)?(\d+[а-яa-z]?(?:[-/]\d+[а-яa-z]?)?)(?=\s|[.(]|$)/i);
  return match?match[1]:'—';
 }
 function preferences(value){
  const p={...defaults},v=value||{};
  p.orientation=v.orientation==='landscape'?'landscape':'portrait';
  p.layout=v.layout==='sections'?'sections':'sheet';
  p.scope=v.scope==='selected'?'selected':'all';
  p.view=v.view==='teachers'?'teachers':'classes';
  p.preset=['portrait','sections','landscape'].includes(v.preset)?v.preset:'custom';
  for(const k of ['fit','subject','room','teacher','group','className','banding','abbreviate'])if(typeof v[k]==='boolean')p[k]=v[k];
  for(const [k,min,max] of [['margin',3,20],['font',9,14]])if(Number.isFinite(Number(v[k])))p[k]=Math.max(min,Math.min(max,Number(v[k])));
  if(!p.subject&&!p.room&&!p.teacher&&!p.group&&!(p.view==='teachers'&&p.className))p.subject=true;
  return p;
 }
 function layouts(value){
  const legacy=value?.schema===2?value:defaults;
  const profiles=value?.schema===3?value.layouts:null;
  const view=value?.view==='teachers'&&(value.schema===2||value.schema===3)?'teachers':'classes';
  return {schema:3,view,layouts:Object.fromEntries(['classes','teachers'].map(key=>[
   key,preferences({...((profiles?.[key])||legacy),view:key})
  ]))};
 }
 function groupLabel(name){
  return String(name||'').replace(/Социально[- ]гуманитарный/gi,'СГ').replace(/Химико[- ]биологический/gi,'ХБ')
   .replace(/Физико[- ]математический/gi,'ФМ').replace(/(?:первая|1[- ]?я)\s*подгруппа/gi,'1')
   .replace(/(?:вторая|2[- ]?я)\s*подгруппа/gi,'2').replace(/подгруппа\s*/gi,'гр. ')
   .replace(/Углубленн[ыё]й/gi,'угл.').replace(/Базовый/gi,'баз.');
 }
 function slotParts(lessons,className){
  const rows=(lessons||[]).filter(l=>!l.cancelled&&!l.parked&&!l.suspended),profiles=className==='10а'?['social','chemical']:className==='11'?['social','chemical','physical']:[];
  const splitProfile=profiles.length&&rows.some(l=>Array.isArray(l.profileAudience)&&l.profileAudience.length&&l.profileAudience.length<profiles.length);
  if(splitProfile&&!rows.some(l=>!l.profileAudience?.length)){
   const laneRows=profiles.map(profile=>rows.filter(l=>l.profileAudience.includes(profile)));
   if(laneRows.every(found=>found.length<=1)){
    const result=[],seen=new Set();
    for(let start=0;start<profiles.length;start++){
     const lesson=laneRows[start][0];
     if(!lesson){result.push({lesson:null,lane:profiles[start],lanes:profiles.length,start,span:1});continue}
     if(seen.has(lesson.id))continue;
     const occupied=laneRows.map((found,i)=>found[0]?.id===lesson.id?i:-1).filter(i=>i>=0),contiguous=occupied.every((x,i)=>i===0||x===occupied[i-1]+1);
     if(contiguous){result.push({lesson,lane:profiles[start],lanes:profiles.length,start,span:occupied.length});seen.add(lesson.id)}
     else result.push({lesson,lane:profiles[start],lanes:profiles.length,start,span:1});
    }
    return result;
   }
   return profiles.flatMap((profile,start)=>{const found=laneRows[start];return found.length?found.map(lesson=>({lesson,lane:profile,lanes:profiles.length,start,span:1})):[{lesson:null,lane:profile,lanes:profiles.length,start,span:1}]});
  }
  const groupLane=l=>{const n=String(l.groupName||'').toLowerCase();if(/мальч|юнош|перв|(?:^|\D)1(?:\D|$)/.test(n))return 0;if(/девоч|втор|(?:^|\D)2(?:\D|$)/.test(n))return 1;return -1},divided=rows.some(l=>groupLane(l)>=0);
  if(divided)return [0,1].flatMap(lane=>{const found=rows.filter(l=>groupLane(l)===lane);return found.length?found.map(lesson=>({lesson,lane,lanes:2,start:lane,span:1})):[{lesson:null,lane,lanes:2,start:lane,span:1}]});
  return rows.map((lesson,start)=>({lesson,lane:null,lanes:Math.max(1,rows.length),start,span:1}));
 }
 const dateLabel=date=>date.slice(8,10)+'.'+date.slice(5,7)+'.'+date.slice(2,4);
 const fileDate=date=>date.split('-').reverse().join('-');
 const scheduleTitle=(view,date)=>'Расписание '+(view==='teachers'?'Учителя ':'')+dateLabel(date);
 const api={defaults,presets,roomNumber,preferences,layouts,groupLabel,slotParts,dateLabel,fileDate,scheduleTitle};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PrintTools=api;
})(typeof globalThis!=='undefined'?globalThis:this);
