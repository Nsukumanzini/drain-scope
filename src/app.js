import './style.css';
import './screens.css';
import { captureEvidence } from './evidence.js';
import { createRoverSafety } from './rover-safety.js';
import { createSound } from './sound.js';
import { armReach, cleanupDuration, armMount, cleanupLabels, cleanupMethod, cleanupStatus } from './cleanup.js';
import { createWorld } from './world.js';
import { scenarios, section, heading, entryAtZ, poolAt, target, sensorRange, waterDepth } from './scenarios.js';

const $=id=>document.getElementById(id);
const storage='drainscope-lab-v1';
const sound=createSound();
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const formatTime=seconds=>[Math.floor(seconds/60),Math.floor(seconds%60)].map(n=>String(n).padStart(2,'0')).join(':');
const metre=n=>n.toFixed(2);
const fresh=key=>({key,distance:0,angle:0,grip:'auto',mode:'chase',elapsed:0,findings:[],evidence:[],alerts:[],finished:false});
function load(){
  try{
    const run=JSON.parse(localStorage.getItem(storage));
    if(run && scenarios[run.key] && Array.isArray(run.findings))return {evidence:[],alerts:[],...run};
  }catch{}
  return fresh('residence');
}
let run=load(), scenario=scenarios[run.key], active=null, tab='findings', pendingPhoto=null;
const safety=createRoverSafety(cancelCleanup,recordAlert);
let speed=0, steer=0, orbit=0, pitch=0, wet=0, hazard='', lastScan=0, frameTime=0;
let world, fallback, dirty=false, operation=null, cleanupNotice=null;
const held=new Map(), markers=new Map();
const viewport=$('viewport'), worldHost=$('world');
const dropletLayer=$('droplets');
for(let i=0;i<13;i++){
  const drop=document.createElement('b');
  drop.style.cssText=`left:${(i*173%89)+5}%;top:${(i*97%79)+7}%;width:${5+i%5*3}px;height:${8+i%5*4}px;animation-delay:${i%4*.16}s`;
  dropletLayer.append(drop);
}
function save(){
  try{localStorage.setItem(storage,JSON.stringify(run));dirty=false;return true;}catch{return false;}
}
function recordAlert(label,level){
  run.alerts.push({label,level,time:run.elapsed,distance:run.distance});
  if(level!=='info')sound.cue(level==='danger'?'blocked':'maintenance');
  save();
  if(tab==='timeline')renderLog();
}
function renderSafety(){
  const connected=safety.link==='online';
  const link=$('linkToggle');
  const label=connected?'Link online':safety.link==='pending'?'Link interrupted':'Reconnect';
  if(link.textContent!==label){
    replaceText('linkToggle',label);
    link.setAttribute('aria-label',connected?'Test connection loss':'Restore connection');
  }
  link.dataset.link=safety.link;
  $('takePhoto').disabled=safety.link==='lost';
  const status=$('safetyAlert');
  const message=safety.link==='lost'?'Connection lost · Drive stopped':
    safety.link==='pending'?'Waiting for tether heartbeat':
    safety.tilt==='cutoff'?'Tilt limit exceeded · Drive stopped':
    safety.stalled?'Motor stalled · Reverse to recover':
    safety.tilt==='warning'?'High tilt':'';
  status.classList.toggle('danger',safety.driveLocked||safety.stalled);
  replaceText('safetyAlert',message);
  replaceText('roll',Math.round(run.angle*180/Math.PI)+'°');
}
function createFallback(){
  $('renderMode').textContent='2D FALLBACK / WEBGL UNAVAILABLE';
  fallback=document.createElement('canvas');fallback.setAttribute('aria-label','2D pipe profile fallback');
  worldHost.replaceChildren(fallback);
  world?.dispose();world=null;
}
try {
  if(new URLSearchParams(location.search).has('fallback')) createFallback();
  else {world=createWorld(worldHost,createFallback);world.build(scenario);}
}catch{createFallback();}

function fallbackDraw(){
  const w=worldHost.clientWidth,h=worldHost.clientHeight;
  if(!w||!h)return;
  if(fallback.width!==w||fallback.height!==h){fallback.width=w;fallback.height=h;}
  const c=fallback.getContext('2d');
  const x=d=>36+(w-72)*d/scenario.length;
  const y=h*.57;
  c.fillStyle='#161d1f';c.fillRect(0,0,w,h);
  c.fillStyle='#aeb8b5';c.font='12px monospace';c.fillText('2D PIPE PROFILE',22,70);
  c.fillStyle='#252d2e';c.fillRect(36,y-46,w-72,92);
  c.strokeStyle='#64716b';c.strokeRect(36,y-46,w-72,92);
  for(let d=2;d<scenario.length;d+=2){
    c.fillStyle='#394547';c.fillRect(x(d),y-46,2,92);
  }
  for(const pool of scenario.pools){
    if(pool.start>run.distance+sensorRange)continue;
    c.fillStyle=pool.depth>.33?'#27535a':'#325357';
    c.fillRect(x(pool.start),y+46-pool.depth*42,x(pool.end)-x(pool.start),pool.depth*42);
  }
  for(const finding of run.findings){
    if(finding.manual)continue;
    const d=scenario.defects.find(d=>d.id===finding.id);
    if(finding.cleanup)continue;
    c.fillStyle=d.severity==='Critical'?'#fa7c65':'#ddab55';
    c.fillRect(x(d.at)-2,y-35,4,64);
  }
  c.fillStyle='#efbb64';c.fillRect(x(run.distance)-8,y+25-Math.abs(run.angle)*48,16,9);
  if(operation){
    c.strokeStyle='#efbb64';c.lineWidth=3;c.beginPath();
    c.moveTo(x(run.distance),y+25);
    c.lineTo(x(run.distance)+(x(operation.defect.at)-x(run.distance))*Math.sin(Math.PI*operation.progress*.9),y+13);
    c.stroke();
  }
  c.fillStyle='#aeb8b5';c.fillText('0 m',36,y+68);
  c.textAlign='right';c.fillText(scenario.length+' m',w-36,y+68);c.textAlign='start';
  return d=>[x(d.at)/w*100,(y-31)/h*100];
}
function fallbackSensor(d){
  const origin=section(scenario,run.distance,run.angle,scenario.radius-.41);
  const yaw=heading(scenario,run.distance)+steer*.48;
  origin[0]+=.232*Math.sin(yaw);origin[2]+=.232*Math.cos(yaw);
  const pan=run.mode==='onboard'?orbit:0;
  const tilt=run.mode==='onboard'?pitch:0;
  const delta=target(scenario,d).map((value,i)=>value-origin[i]);
  const length=Math.hypot(...delta);
  if(length>sensorRange || (delta[0]*Math.sin(yaw+pan)+delta[1]*tilt+delta[2]*Math.cos(yaw+pan))/(length*Math.hypot(1,tilt))<.64)return null;
  for(let f=.1;f<.99;f+=.1){
    const [x,y,z]=origin.map((value,i)=>value+delta[i]*f);
    const [cx,cy]=section(scenario,entryAtZ(scenario,z),0,0);
    if(Math.hypot(x-cx,y-cy)>scenario.radius)return null;
  }
  if(scenario.defects.some(other=>other.obstruction===1 && other.at<d.at && other.at>run.distance))return null;
  return length;
}
function selectDefect(id,fromScene=false){
  active=id;
  if(tab!=='findings')changeTab('findings');
  else renderLog();
  renderMap();
  if(fromScene)location.hash='dashboard';
}
function syncScreen(){
  const dashboard=location.hash==='#dashboard';
  document.body.dataset.screen=dashboard?'dashboard':'simulator';
  $('dashboard').hidden=!dashboard;
  sound.setActive(!dashboard&&!document.hidden);
  if(dashboard){
    cancelCleanup();
    $('evidenceDialog').close();
    save();
    replaceText('summaryDistance',metre(run.distance)+' m');
    $('dashboardTitle').focus({preventScroll:true});
  }
  window.scrollTo(0,0);
}
function renderMap(){
  const map=$('map');
  map.replaceChildren();
  for(let tick=0;tick<=10;tick++){
    const el=document.createElement('span');
    el.className='map-tick';el.style.left=tick*10+'%';map.append(el);
  }
  const icon=document.createElement('span');
  icon.id='mapRover';icon.className='map-rover';icon.title='Rover position';
  icon.style.left=(run.distance/scenario.length*100)+'%';map.append(icon);
  for(const f of run.findings){
    const mark=document.createElement('button');
    mark.className='map-marker '+(f.cleanup?'resolved':f.severity.toLowerCase())+(active===f.id?' selected':'');
    mark.style.left=(f.at/scenario.length*100)+'%';
    mark.title=mark.ariaLabel=f.type+' at '+metre(f.at)+' metres';
    mark.onclick=()=>selectDefect(f.id);map.append(mark);
  }
  $('routeMeta').textContent='Ø '+metre(scenario.radius*2)+' m';
  $('routeEnd').textContent='END / '+scenario.length+' m';
}
function changeTab(next){
  tab=next;
  document.querySelectorAll('[data-tab]').forEach(btn=>{
    btn.classList.toggle('active',btn.dataset.tab===tab);
    btn.setAttribute('aria-pressed',String(btn.dataset.tab===tab));
  });
  renderLog();
}
const defectFor=f=>scenario.defects.find(d=>d.id===f.id);
const manualMaintenance=new Set(['Wall crack','Suspected leak','Damaged joint','Full blockage']);
const needsMaintenance=f=>f.manual?manualMaintenance.has(f.type):!cleanupMethod(defectFor(f));
const actionStatus=f=>f.manual?(needsMaintenance(f)?'Human intervention required':'Operator review'):cleanupStatus(defectFor(f),f);
const severity=f=>f.severity.toLowerCase();
function renderLog(){
  const body=$('tabBody');
  $('count').textContent=run.findings.length;
  $('simCount').textContent=run.findings.length;
  $('photoCount').textContent=run.evidence.length;
  $('summaryCount').textContent=run.findings.length;
  $('summarySerious').textContent=run.findings.filter(needsMaintenance).length;
  $('runMeta').textContent='DS–'+scenario.code+'  /  '+scenario.name;
  $('export').disabled=!run.findings.length;
  if(tab==='findings'){
    body.innerHTML='<div class="section-label"><span>DETECTED DEFECTS</span><span>FROM ENTRY</span></div>';
    if(!run.findings.length){
      body.insertAdjacentHTML('beforeend','<div class="empty"><div class="scan-icon" aria-hidden="true">⊕</div><strong>No findings yet</strong><small>Drive forward to scan the pipe.</small></div>');
      return;
    }
    run.findings.forEach((f,i)=>{
      const row=document.createElement('button');
      row.className='finding '+severity(f)+(f.id===active?' selected':'');
      row.innerHTML=`<span class="finding-index">${String(i+1).padStart(2,'0')}</span><span><strong>${f.type}</strong><small>${f.severity} · ${f.confidence} · ${actionStatus(f)}</small></span><code>${metre(f.at)} m</code>`;
      row.setAttribute('aria-pressed',String(f.id===active));
      row.onclick=()=>selectDefect(f.id);body.append(row);
    });
    const f=run.findings.find(f=>f.id===active);
    if(f)body.insertAdjacentHTML('beforeend',`<div class="details"><h2>${f.type}</h2><dl>
      <dt>Defect location</dt><dd>${metre(f.at)} m</dd><dt>${f.manual?'Rover at capture':'Rover at detection'}</dt><dd>${metre(f.roverAt)} m</dd>
      ${f.manual?'':'<dt>Sensor range to defect</dt><dd>'+metre(f.range)+' m</dd>'}
      <dt>Recorded at</dt><dd>${formatTime(f.time)}</dd>
      <dt>Estimated extent</dt><dd>${f.extent}</dd><dt>Confidence</dt><dd>${f.confidence}</dd>
      <dt>Action</dt><dd>${actionStatus(f)}</dd>
      ${f.cleanup?`<dt>Cleared at</dt><dd>${formatTime(f.cleanup.time)}</dd>`:''}
      </dl>${f.manual?'':'<a class="show-scene" href="#simulator">Show in simulator</a>'}
      ${run.evidence.some(photo=>photo.finding===f.id)?'<button class="show-scene" id="viewEvidence" type="button">View evidence</button>':''}</div>`);
    if($('viewEvidence'))$('viewEvidence').onclick=()=>changeTab('evidence');
  } else if(tab==='evidence'){
    renderEvidence(body);
  } else if(tab==='timeline'){
    const events=[
      ...run.findings.flatMap(f=>[
        {time:f.time,label:f.type,id:f.id,at:f.at},
        ...(f.cleanup?[{time:f.cleanup.time,label:actionStatus(f),id:f.id,at:f.at}]:[])
      ]),
      ...run.evidence.map(photo=>({time:photo.time,label:'Photo saved · '+photo.stage,id:photo.finding,at:photo.roverAt})),
      ...run.alerts.map(alert=>({time:alert.time,label:alert.label,at:alert.distance,level:alert.level}))
    ];
    body.innerHTML='<div class="section-label">RUN TIMELINE</div><ol class="timeline"><li><code>00:00</code> Run started</li></ol>';
    const timeline=body.querySelector('ol');
    for(const item of events.sort((a,b)=>a.time-b.time)){
      const row=document.createElement('li');
      const time=document.createElement('code');time.textContent=formatTime(item.time);
      const description=document.createElement(item.id?'button':'span');
      description.textContent=item.label+' · '+metre(item.at)+' m';
      if(item.id)description.onclick=()=>selectDefect(item.id);
      if(item.level)description.className='timeline-'+item.level;
      row.append(time,description);timeline.append(row);
    }
    if(run.finished)timeline.insertAdjacentHTML('beforeend',`<li><code>${formatTime(run.elapsed)}</code> Run ended</li>`);
  } else {
    body.innerHTML=`<div class="section-label">MAINTENANCE REPORT</div><div class="report">
      <p>Simulated inspection · ${scenario.name}</p>
      <p><strong>${run.findings.length}</strong> logged findings</p>
      <ul>${run.findings.map(f=>`<li><strong>${metre(f.at)} m · ${f.type}</strong><small>${f.severity} · ${f.confidence} · ${f.extent}<br>${actionStatus(f)}</small></li>`).join('')}</ul>
      <button id="finish">${run.finished?'Resume run':'End run for comparison'}</button>
      ${run.finished?`<details><summary>Compare reported vs. ground truth</summary><ul>${scenario.defects.map(d=>{
        const f=run.findings.find(f=>f.id===d.id);
        return `<li><strong>${metre(d.at)} m · ${{grease:'Grease',object:'Obstructing object',joint:'Joint damage',leak:'Burst / ingress',crack:'Crack'}[d.kind]}</strong><small>${d.extent} · ${f?`Reported at ${metre(f.at)} m · offset ${metre(Math.abs(f.at-d.at))} m · detected from ${metre(f.range)} m`:'Missed'}</small></li>`;
      }).join('')}</ul></details>`:''}</div>`;
    $('finish').onclick=()=>{run.finished=!run.finished;halt();save();renderLog();};
  }
}
function syncEvidenceFields(){
  const isNew=!$('photoFinding').value;
  $('manualFields').hidden=!isNew;
  $('manualDistance').disabled=!isNew;
}
function openEvidence(){
  const dialog=$('evidenceDialog');
  if(dialog.open||safety.link==='lost')return;
  cancelCleanup();
  const canvas=world?world.capture():fallback;
  const image=captureEvidence(canvas);
  if(!image)return;
  pendingPhoto={image,roverAt:run.distance,time:run.elapsed,capturedAt:new Date().toISOString(),
    view:world?(run.mode==='onboard'?'Onboard view':'Chase view'):'2D fallback'};
  $('evidenceForm').reset();
  $('photoFinding').replaceChildren(new Option('New manual finding',''));
  for(const f of run.findings)$('photoFinding').add(new Option(f.type+' · '+metre(f.at)+' m',f.id));
  if(active&&run.findings.some(f=>f.id===active))$('photoFinding').value=active;
  $('photoPreview').src=image;
  $('manualDistance').max=String(scenario.length);
  $('manualDistance').value=metre(run.distance);
  replaceText('photoPosition',pendingPhoto.view+' · Rover at '+metre(run.distance)+' m');
  replaceText('photoError','');
  syncEvidenceFields();
  dialog.showModal();
}
function saveEvidence(event){
  event.preventDefault();
  if(!pendingPhoto)return;
  const findingId=$('photoFinding').value;
  const photo={...pendingPhoto,id:crypto.randomUUID(),finding:findingId,
    clock:$('photoClock').value,stage:$('photoStage').value,note:$('photoNote').value.trim()};
  if(!findingId){
    const type=$('manualType').value;
    const severity=type==='Full blockage'?'Critical':manualMaintenance.has(type)?'High':'Moderate';
    const finding={id:photo.id,manual:true,at:Number($('manualDistance').value),
      type,severity,extent:'Unmeasured',confidence:'Operator tagged',
      time:photo.time,roverAt:photo.roverAt,range:null};
    run.findings.push(finding);
    photo.finding=finding.id;
  }
  run.evidence.push(photo);
  if(!save()){
    run.evidence.pop();
    if(!findingId)run.findings.pop();
    replaceText('photoError','Browser storage is full. This photo could not be saved.');
    return;
  }
  active=photo.finding;
  $('evidenceDialog').close();
  changeTab('evidence');renderMap();
  location.hash='dashboard';
}
function renderEvidence(body){
  body.innerHTML='<div class="section-label">INSPECTION PHOTOS</div>';
  if(!run.evidence.length){
    body.insertAdjacentHTML('beforeend','<div class="empty"><strong>No photos yet</strong><small>Use Photo in the simulator to capture and tag evidence.</small></div>');
    return;
  }
  for(const photo of [...run.evidence].reverse()){
    const f=run.findings.find(item=>item.id===photo.finding);
    const card=document.createElement('article');card.className='evidence-card';
    const img=document.createElement('img');img.src=photo.image;img.alt=photo.view+' at '+metre(photo.roverAt)+' m';
    const content=document.createElement('div');
    const heading=document.createElement('h2');heading.textContent=photo.stage+' · '+(f?.type??'Observation');
    const details=document.createElement('small');
    details.textContent=(f?metre(f.at)+' m from entry · ':'')+
      (photo.clock?photo.clock+' o’clock · ':'')+new Date(photo.capturedAt).toLocaleString();
    const camera=document.createElement('small');camera.textContent=photo.view+' · Rover at '+metre(photo.roverAt)+' m';
    content.append(heading,details,camera);
    if(photo.note){
      const note=document.createElement('p');note.textContent=photo.note;content.append(note);
    }
    const download=document.createElement('a');download.className='show-scene';download.href=photo.image;
    download.download='drainscope-'+photo.id+'.jpg';download.textContent='Download photo';
    content.append(download);
    if(f){
      const show=document.createElement('button');show.className='show-scene';show.type='button';
      show.textContent='View finding';show.onclick=()=>selectDefect(f.id);content.append(show);
    }
    card.append(img,content);body.append(card);
  }
}
function csv(){
  const rows=[['data_source','scenario','issue_type','severity','estimated_extent','confidence','time_s','defect_entry_m','rover_at_detection_m','sensor_distance_m','action_status','cleanup_tool','cleanup_time_s','finding_source','photo_count'],
    ...run.findings.map(f=>['Simulation',scenario.name,f.type,f.severity,f.extent,f.confidence,f.time.toFixed(2),metre(f.at),metre(f.roverAt),f.range==null?'':metre(f.range),actionStatus(f),f.cleanup?.method??'',f.cleanup?.time.toFixed(2)??'',f.manual?'Operator':'Simulated sensor',run.evidence.filter(photo=>photo.finding===f.id).length])];
  const blob=new Blob(['\ufeff'+rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');link.href=url;link.download='drainscope-'+run.key+'.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function halt(){
  held.clear();speed=0;readout('speed','0.00');
  document.querySelectorAll('[data-drive]').forEach(b=>b.classList.remove('pressed'));
}
function findCleanupTarget(){
  const yaw=heading(scenario,run.distance)+steer*.48;
  const origin=section(scenario,run.distance,run.angle,scenario.radius-.012);
  const [x,y,z]=armMount;
  const lateral=x*Math.cos(run.angle)-y*Math.sin(run.angle);
  origin[0]+=lateral*Math.cos(yaw)+z*Math.sin(yaw);
  origin[1]+=x*Math.sin(run.angle)+y*Math.cos(run.angle);
  origin[2]+=-lateral*Math.sin(yaw)+z*Math.cos(yaw);
  return run.findings.flatMap(f=>{
    const defect=defectFor(f);
    if(!defect||f.cleanup||f.at<run.distance-.04)return [];
    const range=Math.hypot(...target(scenario,defect).map((v,i)=>v-origin[i]));
    return [{finding:f,defect,range,method:cleanupMethod(defect)}];
  }).sort((a,b)=>a.range-b.range)[0];
}
function updateCleanupControl(){
  const control=$('cleanup');
  const candidate=findCleanupTarget();
  const ready=!run.finished && !safety.driveLocked && candidate?.method && candidate.range<=armReach;
  control.disabled=Boolean(operation)||!ready||Math.abs(speed)>.05;
  replaceText('cleanup',candidate?.method&&candidate.range<=armReach?cleanupLabels[candidate.method].action:'Cleanup arm');
  let status=cleanupNotice?.message??'';
  if(operation)status=cleanupLabels[operation.method].action+' · in progress';
  else if(!run.finished && candidate?.range<=armReach)status=candidate.method
    ? (Math.abs(speed)>.05?'Stop to use the cleanup arm':'Cleanup arm in reach · E')
    : 'Human intervention required';
  else if(!run.finished && candidate?.method && candidate.range<1.6) status='Move closer to use the cleanup arm';
  replaceText('toolStatus',status);
}
function startCleanup(){
  if(operation||run.finished||safety.driveLocked||document.body.dataset.screen!=='simulator'||Math.abs(speed)>.05)return;
  const candidate=findCleanupTarget();
  if(!candidate?.method||candidate.range>armReach)return;
  halt();
  cleanupNotice=null;
  operation={...candidate,progress:0};
  sound.cue('start');
  updateCleanupControl();
}
function cancelCleanup(){
  operation=null;
  halt();
}
function advanceCleanup(dt){
  run.elapsed+=dt;
  operation.progress+=dt/cleanupDuration;
  if(operation.progress<1)return;
  cleanupNotice={message:cleanupLabels[operation.method].done,until:performance.now()+3000};
  operation.finding.cleanup={method:operation.method,time:run.elapsed};
  sound.cue('cleared');
  operation=null;
  halt();
  save();renderLog();renderMap();
}
function updateCamera(){
  const onboard=run.mode==='onboard';
  $('camCode').textContent=onboard?'CAM 02':'CAM 01';
  $('camName').textContent=onboard?'ONBOARD VIEW':'CHASE VIEW';
  $('camera').setAttribute('aria-pressed',String(onboard));
  viewport.classList.toggle('onboard',onboard);
}
function switchCamera(){run.mode=run.mode==='chase'?'onboard':'chase';orbit=pitch=0;updateCamera();save();}
function newRun(key){
  cancelCleanup();safety.reset();cleanupNotice=null;run=fresh(key);scenario=scenarios[key];active=null;orbit=pitch=steer=wet=0;hazard='';
  for(const mark of markers.values())mark.remove();markers.clear();
  $('grip').value=run.grip;$('scenario').value=key;
  world?.build(scenario);save();updateCamera();changeTab('findings');renderMap();
  readout('distance','0.00');
  replaceText('gripStatus','Floor');
  replaceText('feedClock','00:00');
  replaceText('hazard','');
  dropletLayer.style.opacity='0';
  $('mapRover').style.left='0%';
  renderSafety();
}
$('scenario').innerHTML=Object.entries(scenarios).map(([key,s])=>`<option value="${key}">${s.name}</option>`).join('');
$('scenario').value=run.key;$('grip').value=run.grip;
$('scenario').onchange=e=>{newRun(e.target.value);e.target.blur();};
$('grip').onchange=e=>{run.grip=e.target.value;e.target.blur();save();};
$('newRun').onclick=()=>newRun(run.key);
function refreshSoundControl(){
  const button=$('soundToggle');
  const enabled=sound.available&&!sound.muted;
  button.disabled=!sound.available;
  button.setAttribute('aria-pressed',String(enabled));
  replaceText('soundToggle',!sound.available?'Sound unavailable':enabled?'Sound on':'Sound off');
}
// Browsers may defer Web Audio until a trusted user gesture.
for(const event of ['pointerup','touchend','click','keydown']){
  addEventListener(event,e=>{
    if(e.isTrusted && !e.target.closest?.('#soundToggle'))sound.unlock();
  },{capture:true,passive:true});
}
$('soundToggle').onclick=()=>{sound.toggle();refreshSoundControl();};
refreshSoundControl();
$('takePhoto').onclick=openEvidence;
$('cancelPhoto').onclick=()=>$('evidenceDialog').close();
$('evidenceDialog').addEventListener('close',()=>{pendingPhoto=null;});
$('evidenceForm').onsubmit=saveEvidence;
$('photoFinding').onchange=syncEvidenceFields;
for(let hour=1;hour<=12;hour++)$('photoClock').add(new Option(hour+" o’clock",String(hour)));
$('linkToggle').onclick=()=>{safety.toggleLink(performance.now());renderSafety();};
$('stop').onclick=cancelCleanup;$('cleanup').onclick=startCleanup;$('camera').onclick=switchCamera;$('export').onclick=csv;
addEventListener('hashchange',syncScreen);
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>changeTab(b.dataset.tab));
updateCamera();renderMap();changeTab('findings');syncScreen();
const keymap={KeyW:'forward',ArrowUp:'forward',KeyS:'reverse',ArrowDown:'reverse',KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right'};
addEventListener('keydown',e=>{
  if(document.body.dataset.screen==='dashboard'||$('evidenceDialog').open||e.target.closest('select,input,textarea')||e.ctrlKey||e.metaKey||e.altKey)return;
  if(keymap[e.code]){
    e.preventDefault();
    if(!e.repeat)held.set(e.code,keymap[e.code]);
  }else if(e.code==='KeyP'&&!e.repeat){e.preventDefault();openEvidence();}
  else if(e.code==='KeyE'&&!e.repeat){e.preventDefault();startCleanup();}
  else if(e.code==='KeyC'&&!e.repeat)switchCamera();
  else if(e.code==='Space'&&!e.target.closest('button')){e.preventDefault();cancelCleanup();}
});
addEventListener('keyup',e=>held.delete(e.code));
addEventListener('blur',()=>{cancelCleanup();save();});
addEventListener('pagehide',save);
document.addEventListener('visibilitychange',()=>{
  sound.setActive(!document.hidden&&document.body.dataset.screen==='simulator');
  if(document.hidden){cancelCleanup();save();}
});
for(const b of document.querySelectorAll('[data-drive]')){
  const key=e=>'pointer'+e.pointerId;
  b.onpointerdown=e=>{
    if(e.button!==0)return;
    e.preventDefault();b.setPointerCapture(e.pointerId);held.set(key(e),b.dataset.drive);b.classList.add('pressed');
  };
  b.onpointerup=b.onpointercancel=b.onlostpointercapture=e=>{held.delete(key(e));b.classList.remove('pressed');};
}
let drag;
worldHost.onpointerdown=e=>{
  if(e.button===0){drag={id:e.pointerId,x:e.clientX,y:e.clientY};worldHost.setPointerCapture(e.pointerId);}
};
worldHost.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  orbit=clamp(orbit-(e.clientX-drag.x)*.008,-.72,.72);
  pitch=clamp(pitch-(e.clientY-drag.y)*.009,-.62,.65);
  drag={id:e.pointerId,x:e.clientX,y:e.clientY};
};
worldHost.onpointerup=worldHost.onpointercancel=worldHost.onlostpointercapture=()=>{drag=null;};

function detect(){
  let newCue=null;
  for(const d of scenario.defects){
    if(run.findings.some(f=>f.id===d.id))continue;
    const range=world?world.visible(d):fallbackSensor(d);
    if(range===null)continue;
    const {id,at,type,severity,extent,confidence}=d;
    run.findings.push({id,at,type,severity,extent,confidence,time:run.elapsed,roverAt:run.distance,range});
    if(!cleanupMethod(d))newCue='maintenance';
    else newCue??='finding';
  }
  if(newCue){sound.cue(newCue);renderLog();renderMap();save();}
}
function showMarkers(project){
  for(const f of run.findings){
    if(f.manual)continue;
    let mark=markers.get(f.id);
    if(!mark){
      mark=document.createElement('button');mark.type='button';mark.className='scene-marker';
      mark.title=mark.ariaLabel='Inspect '+f.type+' at '+metre(f.at)+' metres';

      mark.onclick=()=>selectDefect(f.id,true);$('markers').append(mark);markers.set(f.id,mark);
    }
    const p=project(scenario.defects.find(d=>d.id===f.id));
    mark.hidden=!p;
    if(p){mark.style.left=p[0]+'%';mark.style.top=p[1]+'%';}
    if(mark.textContent!==(f.cleanup?'✓':'!'))mark.textContent=f.cleanup?'✓':'!';
    mark.className='scene-marker '+(f.cleanup?'resolved':severity(f))+(active===f.id?' selected':'');
  }
}
function readout(id,value){
  const text=$(id).firstChild;
  if(text.data!==value+' ')text.data=value+' ';
}
function replaceText(id,value){
  const el=$(id);
  if(el.textContent!==value)el.textContent=value;
}
function tick(ms){
  const t=ms/1000,dt=Math.min(t-(frameTime||t),.25);
  frameTime=t;
  if(document.body.dataset.screen==='dashboard'){requestAnimationFrame(tick);return;}
  safety.updateLink(ms);
  const input=new Set(held.values());
  const controlsLocked=run.finished||operation||safety.driveLocked||$('evidenceDialog').open;
  const command=controlsLocked?0:Number(input.has('forward'))-Number(input.has('reverse'));
  const steering=controlsLocked?0:Number(input.has('right'))-Number(input.has('left'));
  let drive=safety.stalled&&command>0?0:command;
  steer+=(steering*.69-steer)*(1-Math.exp(-dt*7));
  const pool=poolAt(scenario,run.distance);
  const upcoming=poolAt(scenario,run.distance+(drive<0?-.72:.72));
  const bypass=[pool,upcoming].some(p=>p && p.depth<=.32);
  let angle=run.grip==='manual'?1.03:run.grip==='auto'&&bypass?.96:0;
  angle=clamp(angle+steer*(angle?.31:.72),-.63,1.24);
  if(!operation)run.angle+=(angle-run.angle)*(1-Math.exp(-dt*3.2));
  safety.updateTilt(run.angle);
  if(safety.driveLocked)drive=0;
  const wetFloor=pool && pool.depth<=.32 && scenario.radius*(1-Math.cos(run.angle))<waterDepth(pool,run.distance)-.01;
  if(wetFloor && Math.abs(speed)>.07 && wet<.18) wet=1.65;
  wet=Math.max(0,wet-dt);
  speed+=(drive*(wetFloor?.66:1.18)-speed)*(1-Math.exp(-dt*(drive?3.9:13)));
  if(Math.abs(speed)<.004)speed=0;
  const stoppedPool=scenario.pools.find(p=>p.depth>.32);
  const plug=scenario.defects.find(d=>d.obstruction>=1);
  const stopAt=Math.min(scenario.length-.38,stoppedPool?stoppedPool.start-.29:Infinity,plug?plug.at-plug.span*.5-.21:Infinity);
  const previousHazard=hazard;
  const next=run.distance+speed*dt;
  if(next>=stopAt && speed>0){run.distance=stopAt;speed=0;hazard=plug?'PIPE BLOCKED':stoppedPool?'DEEP WATER':'END OF PIPE';}
  else if(next<=0&&speed<0){run.distance=0;speed=0;hazard='AT ENTRY';}
  else {run.distance=clamp(next,0,stopAt);hazard=run.distance>=stopAt-.001 && drive>=0?(plug?'PIPE BLOCKED':stoppedPool?'DEEP WATER':'END OF PIPE'):wetFloor?'SHALLOW WATER':'';}
  safety.updateStall(safety.driveLocked?0:command,hazard==='PIPE BLOCKED',dt);
  if(!run.finished && (drive||steering||speed)){run.elapsed+=dt;dirty=true;}
  if(run.finished)hazard='RUN ENDED';
  if(hazard!==previousHazard && (hazard==='PIPE BLOCKED'||hazard==='DEEP WATER'))sound.cue('blocked');
  if(operation)advanceCleanup(dt);
  sound.update({
    speed,wet:wetFloor,operation,onboard:run.mode==='onboard',wall:Math.abs(run.angle)>.54
  });
  const state={...run,speed,steer,orbit,pitch,operation};
  if(world)world.draw(state,dt,t);
  const project=world?world.project:fallbackDraw();
  if(!run.finished && safety.link!=='lost' && run.distance>.01 && t-lastScan>.11){detect();lastScan=t;}
  showMarkers(project);
  if(cleanupNotice && ms>cleanupNotice.until)cleanupNotice=null;
  updateCleanupControl();
  renderSafety();
  readout('distance',metre(run.distance));
  readout('speed',metre(Math.abs(speed)));
  replaceText('gripStatus',Math.abs(run.angle)>.54?'Wall':run.grip==='off'?'Off':'Floor');
  $('gripStatus').classList.toggle('gripping',Math.abs(run.angle)>.54);
  replaceText('hazard',hazard);
  replaceText('feedClock',formatTime(run.elapsed));
  $('mapRover').style.left=(run.distance/scenario.length*100)+'%';
  dropletLayer.style.opacity=run.mode==='onboard'?String(Math.min(1,wet*1.5)):'0';
  requestAnimationFrame(tick);
}
setInterval(()=>{if(dirty)save();},750);
requestAnimationFrame(tick);
