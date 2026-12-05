import * as T from 'three';
import { armMount } from './cleanup.js';
import { section, heading, entryAtZ, target, sensorRange, waterDepth } from './scenarios.js';

const V = (x, y, z) => new T.Vector3(x, y, z);
const pv = values => V(...values);
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function concrete() {
  const rng = random(61);
  const canvas = Object.assign(document.createElement('canvas'), {width:512, height:512});
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(512,512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const p = (y * 512 + x) * 4;
    const tone = 82 + (rng()-.5)*49 + 10*Math.sin(x*.08 + y*.033) + 7*Math.sin(y*.18+x*.14);
    pixels.data.set([tone*1.01, tone, tone*.88, 255], p);
  }
  ctx.putImageData(pixels,0,0);
  for(let i=0;i<650;i++){
    const x=rng()*512, y=rng()*512, radius=2+rng()*25;
    const grad=ctx.createRadialGradient(x,y,0,x,y,radius);
    grad.addColorStop(0, i%2 ? 'rgba(13,17,13,.27)' : 'rgba(172,159,121,.19)');
    grad.addColorStop(1,'transparent');
    ctx.fillStyle=grad;
    ctx.fillRect(x-radius,y-radius,radius*2,radius*2);
  }
  for(let i=0;i<4200;i++){
    ctx.fillStyle=i%2?'#25251d75':'#c9c6b059';
    ctx.fillRect(rng()*512,rng()*512,1+rng()*3,1+rng()*2);
  }
  const tex=new T.CanvasTexture(canvas);
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.colorSpace=T.SRGBColorSpace;
  return tex;
}

function surface(s, start, end, strips, sample, repeats = 1) {
  const segments = Math.max(2, Math.ceil((end-start)*10));
  const pos=[], uv=[], indices=[];
  for(let i=0;i<=segments;i++) for(let j=0;j<=strips;j++){
    const d=start+(end-start)*i/segments;
    pos.push(...sample(d,j/strips));
    uv.push(j/strips*repeats,d/2.2);
    if(i<segments && j<strips){
      const a=i*(strips+1)+j, b=a+strips+1;
      indices.push(a,a+1,b,a+1,b+1,b);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export function createWorld(host, lost) {
  const renderer = new T.WebGLRenderer({antialias:true, powerPreference:'low-power'});
  const gl=renderer.getContext();
  const info=gl.getExtension('WEBGL_debug_renderer_info');
  const software=info && /swiftshader|llvmpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  const maxScale=software?.72:Math.min(devicePixelRatio,matchMedia('(pointer: coarse)').matches?1.25:1.45);
  renderer.setPixelRatio(maxScale);
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.38;
  host.replaceChildren(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', e=>{e.preventDefault();lost();});
  const camera=new T.PerspectiveCamera(68,1,.035,34);
  const texture=concrete();
  texture.anisotropy=Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
  const mat=(color, roughness=.63, metalness=.12)=>new T.MeshStandardMaterial({color,roughness,metalness});
  const concreteMat=new T.MeshStandardMaterial({map:texture,bumpMap:texture,bumpScale:.034,roughness:.87,side:T.DoubleSide});
  const seamMat=new T.MeshStandardMaterial({color:0x757061,map:texture,bumpMap:texture,bumpScale:.022,roughness:.72,side:T.DoubleSide});
  const rubber=mat(0x161b1b,.95), tread=mat(0x363d39,.92), yellow=mat(0xe2a43c,.42,.32), frame=mat(0x252d2e,.6,.35);
  const steel=mat(0x647475,.36,.64), glass=mat(0x0b242a,.24,.45);
  const lamp=new T.MeshBasicMaterial({color:0xffe9b1}), red=new T.MeshBasicMaterial({color:0xf55025});
  const grease=mat(0x55432a,.46), greaseLight=mat(0x86704b,.58), dark=mat(0x171613,.83);
  const waterMat = new T.ShaderMaterial({
    uniforms:{time:{value:0}, light:{value:V(0,0,0)}}, side:T.DoubleSide,
    vertexShader:'varying vec3 p; void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}',
    fragmentShader:`
      varying vec3 p; uniform float time; uniform vec3 light;
      void main(){
        float wave=sin(p.z*41.+sin(p.x*15.+time)*2.+time*3.)*.47 + sin(p.x*34.-p.z*20.+time*2.)*.30;
        float beam=exp(-pow((p.x-light.x)*2.4,2.))*exp(-abs(p.z-light.z-1.5)*.33);
        vec3 eye=normalize(cameraPosition-p);
        float glint=pow(max(0.,.5+wave*.55),6.);
        float fresnel=pow(1.-abs(eye.y),3.);
        vec3 col=vec3(.07,.12,.125)+(vec3(.14,.175,.155)*fresnel+vec3(.65,.57,.36)*glint)*beam;
        gl_FragColor=vec4(col,1.);
      }`
  });
  const shadowCanvas=Object.assign(document.createElement('canvas'),{width:64,height:64});
  const sh=shadowCanvas.getContext('2d');
  const fade=sh.createRadialGradient(32,32,2,32,32,32);
  fade.addColorStop(0,'#000d'); fade.addColorStop(1,'#0000');
  sh.fillStyle=fade; sh.fillRect(0,0,64,64);
  const shadowTex=new T.CanvasTexture(shadowCanvas);
  const shadowMat=new T.MeshBasicMaterial({map:shadowTex,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,side:T.DoubleSide});
  const transientMaterials=new Set();
  let scene, rover, arm, piston, endEffector, brush, claws, cargo, defects, cable, shadow, rig, s, pipe, blockers, wheels, rain, streaks, head, fill, aim, lastTime;
  const los=new T.Raycaster(), sensorHeading=V(), look=V(), up=V(0,1,0);
  const object=(parent,geo,material,x=0,y=0,z=0)=>{
    const mesh=new T.Mesh(geo,material);
    mesh.position.set(x,y,z);parent.add(mesh);return mesh;
  };
  const box=(parent,m,w,h,l,x,y,z)=>object(parent,new T.BoxGeometry(w,h,l),m,x,y,z);
  const line=(parent, points, color, radius=.008)=>{
    const curve=new T.CatmullRomCurve3(points);
    return object(parent,new T.TubeGeometry(curve,Math.max(4,points.length*3),radius,5,false),color);
  };
  function build(scenario) {
    if(scene) scene.traverse(o=>o.geometry?.dispose());
    for(const material of transientMaterials){material.map?.dispose();material.dispose();}
    transientMaterials.clear();
    s=scenario; scene=new T.Scene();scene.background=new T.Color(0x070b0b);scene.fog=new T.FogExp2(0x101716,.105);
    const hemisphere=new T.HemisphereLight(0xa5b4af,0x554530,1.18);scene.add(hemisphere);
    pipe=object(scene,surface(s,-3,s.length+.12,56,(d,f)=>section(s,d,f*Math.PI*2),3),concreteMat);
    blockers=[];defects=new Map();
    const joints=new Set([-.16,1.55]);
    for(let d=3.55;d<s.length;d+=2) joints.add(d);
    for(const d of s.defects.filter(d=>d.kind==='joint')) joints.add(d.at);
    for(const d of joints){
      object(scene,surface(s,d-.07,d+.07,40,(z,f)=>section(s,z,f*Math.PI*2,s.radius-.024),3),seamMat);
      object(scene,surface(s,d-.016,d+.014,40,(z,f)=>section(s,z,f*Math.PI*2,s.radius-.029)),dark).material.side=T.DoubleSide;
    }
    const cap=object(scene,new T.CircleGeometry(s.radius,48),concreteMat,...section(s,s.length+.1,0,0));
    blockers.push(cap);
    const rng=random(91);
    // Low floor relief catches the lamps and interrupts wet reflections.
    const stones=new T.InstancedMesh(new T.DodecahedronGeometry(1,0),mat(0x49483b),210);
    const dummy=new T.Object3D();
    for(let i=0;i<stones.count;i++){
      const pos=section(s,rng()*s.length,(rng()-.5)*1.5,s.radius-.011);
      const size=.011+rng()*.041;
      dummy.position.set(...pos);dummy.scale.set(size*1.6,size*.52,size);
      dummy.rotation.y=rng()*6;dummy.updateMatrix();stones.setMatrixAt(i,dummy.matrix);
    }
    scene.add(stones);transientMaterials.add(stones.material);
    for(const p of s.pools) {
      object(scene,surface(s,p.start,p.end,8,(d,f)=>{
        const depth=waterDepth(p,d);
        const a=Math.acos(1-depth/s.radius);
        const edge=section(s,d,Math.asin((2*f-1)*Math.sin(a)),s.radius-.003);
        edge[1]=depth+.002;
        return edge;
      }),waterMat);
    }
    streaks=[];
    for(const d of s.defects){
      const g=new T.Group();scene.add(g);defects.set(d.id,g);
      if(d.kind==='grease'){
        const solid=d.obstruction===1;
        for(let i=0;i<(solid?33:17);i++){
          const ring=(rng()-.5)*(solid?6.28:1.22);
          const at=d.at+(rng()-.5)*d.span;
          const pl=section(s,at,d.angle+ring,s.radius-(solid?.48:.09));
          const blob=object(g,new T.IcosahedronGeometry(1,1),i%3?grease:greaseLight,...pl);
          blob.rotation.set(rng(),rng()*3,rng());
          blob.scale.set((solid?.39:.12)+rng()*.14,(solid?.42:.085)+rng()*.14,.12+rng()*d.span*.36);
        }
        if(solid){
          const plug=object(g,new T.SphereGeometry(1,32,16),grease,...section(s,d.at,0,0));
          plug.scale.set(s.radius*.99,s.radius*.99,.41);
          blockers.push(plug);
        }
      } else if(d.kind==='object'){
        const debrisMaterial=mat(0xa3784d);transientMaterials.add(debrisMaterial);
        const debris=box(g,debrisMaterial,.34,.23,.48,...section(s,d.at,d.angle,s.radius-.15));
        debris.rotation.set(.32,.55,-.46);
        for(let i=0;i<4;i++){
          const slat=box(debris,frame,.022,.01,.44,-.12+i*.08,.12,0);
          slat.rotation.y=.03;
        }
        blockers.push(debris);
      } else if(d.kind==='leak'){
        const p=pv(target(s,d));
        const hole=object(g,new T.CircleGeometry(.14,15),dark,...p);
        hole.lookAt(pv(section(s,d.at,0,0)));
        const start=p.clone();
        for(let i=0;i<9;i++){
          const end=start.clone().add(V(-.3-rng()*.34,-start.y+.19,(rng()-.5)*.44));
          const mid=start.clone().lerp(end,.44).add(V(-.10,.11,0));
          const jet=line(g,[start,mid,end],new T.MeshBasicMaterial({color:i%2?0x92b0a7:0x558984,transparent:true,opacity:.38}),.004+rng()*.006);
          streaks.push(jet);transientMaterials.add(jet.material);
        }
      } else {
        const span=d.kind==='joint'?.17:.23;
        const pts=Array.from({length:8},(_,i)=>pv(section(s,d.at+((i%3)-1)*.032,d.angle-span+i*span*2/7,s.radius-.038)));
        if(d.kind==='crack') pts.forEach((p,i)=>p.z+=(i-3.5)*.044);
        line(g,pts,dark,.016);
        line(g,[pts[3],pv(section(s,d.at+.11,d.angle+.07,s.radius-.037)),pv(section(s,d.at+.19,d.angle+.11,s.radius-.037))],dark,.008);
      }
    }
    rover=new T.Group();scene.add(rover);
    object(rover,new T.SphereGeometry(.043,12,8),yellow,...armMount);
    arm=new T.Group();scene.add(arm);
    piston=object(arm,new T.CylinderGeometry(.017,.028,1,10),steel);
    endEffector=new T.Group();arm.add(endEffector);
    brush=new T.Group();endEffector.add(brush);
    box(brush,yellow,.15,.036,.075,0,0,0);
    for(let i=0;i<9;i++)box(brush,rubber,.011,.035,.066,(i-4)*.015,-.033,0);
    claws=[-1,1].map(side=>{
      const jaw=new T.Group();endEffector.add(jaw);
      box(jaw,steel,.033,.11,.045,0,-.045,0);
      box(jaw,yellow,.052,.026,.045,-side*.016,-.091,0);
      return jaw;
    });
    cargo=box(rover,yellow,.29,.16,.24,0,.407,-.15);
    cargo.visible=false;
    box(rover,frame,.39,.108,.63,0,.145,0);
    box(rover,yellow,.40,.084,.53,0,.239,-.018);
    box(rover,frame,.31,.023,.42,0,.29,-.035);
    box(rover,steel,.255,.028,.192,0,.308,-.104);
    box(rover,frame,.21,.013,.15,0,.327,-.104);
    for(let i=0;i<6;i++)box(rover,steel,.012,.010,.116,(i-2.5)*.029,.336,-.104);
    for(const x of [-.171,.171]){
      box(rover,steel,.033,.033,.48,x,.288,-.033);
      box(rover,red,.067,.028,.016,x,.232,-.294);
      box(rover,frame,.088,.066,.057,x,.264,.251);
      box(rover,lamp,.068,.046,.008,x,.265,.284);
    }
    box(rover,steel,.085,.072,.09,0,.327,.10);
    box(rover,frame,.155,.14,.15,0,.403,.116);
    box(rover,steel,.128,.115,.019,0,.403,.195);
    const lens=object(rover,new T.CylinderGeometry(.045,.045,.024,24),glass,0,.405,.213);
    lens.rotation.x=Math.PI/2;
    for(const x of [-.14,.14])for(const z of [-.234,.203]){
      const bolt=object(rover,new T.CylinderGeometry(.013,.013,.009,6),steel,x,.287,z);
      bolt.rotation.y=.15;
    }
    wheels=[];
    for(const x of [-.224,.224])for(const z of [-.206,.206]){
      const w=new T.Group();rover.add(w);w.position.set(x,.119,z);wheels.push(w);
      object(w,new T.CylinderGeometry(.111,.111,.076,20),rubber).rotation.z=Math.PI/2;
      object(w,new T.CylinderGeometry(.063,.063,.083,12),steel).rotation.z=Math.PI/2;
      object(w,new T.CylinderGeometry(.027,.027,.092,10),frame).rotation.z=Math.PI/2;
      for(let i=0;i<13;i++){
        const a=i*Math.PI*2/13;
        box(w,tread,.083,.018,.034,0,Math.cos(a)*.108,Math.sin(a)*.108).rotation.x=a;
      }
    }
    const decal=Object.assign(document.createElement('canvas'),{width:256,height:64});
    const dx=decal.getContext('2d');dx.fillStyle='#dca23e';dx.fillRect(0,0,256,64);
    dx.fillStyle='#22251a';dx.font='bold 37px monospace';dx.textAlign='center';dx.fillText('DS-01',128,46);
    const decalTexture=new T.CanvasTexture(decal);decalTexture.colorSpace=T.SRGBColorSpace;
    const decalMat=new T.MeshBasicMaterial({map:decalTexture,side:T.DoubleSide});
    transientMaterials.add(decalMat);
    const label=object(rover,new T.PlaneGeometry(.17,.043),decalMat,0,.241,-.286);
    label.rotation.y=Math.PI;
    cable=object(scene,new T.BufferGeometry(),mat(0xc18837,.54));
    shadow=object(scene,new T.PlaneGeometry(.88,1.06),shadowMat);
    head=new T.SpotLight(0xffdf9b,13,11,.62,.68,1.45);
    aim=new T.Object3D();head.target=aim;
    fill=new T.PointLight(0xc3d5c8,2.0,4,1.7);
    const entry=new T.PointLight(0xc2ccae,3.4,8,1.65);
    entry.position.copy(pv(section(s,-.95,2.6,s.radius-.32)));
    scene.add(head,aim,fill,entry);
    const drops=new Float32Array(117);
    const dropGeo=new T.BufferGeometry();dropGeo.setAttribute('position',new T.BufferAttribute(drops,3));
    rain=new T.Points(dropGeo,new T.PointsMaterial({color:0xa5b8b0,size:.016,transparent:true,opacity:.55}));
    rain.frustumCulled=false;scene.add(rain);transientMaterials.add(rain.material);
    rig=false;lastTime=-10;
  }
  function resize(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h)return;
    renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
  }
  const observer=new ResizeObserver(resize);observer.observe(host);
  function drawCleanup(state){
    const {operation,findings,mode}=state;
    for(const [id,group] of defects){
      group.visible=!findings.some(f=>f.id===id&&f.cleanup);
      group.position.set(0,0,0);
    }
    cargo.visible=findings.some(f=>f.cleanup?.method==='gripper');
    arm.visible=mode==='chase'||Boolean(operation);
    if(!arm.visible)return;
    const base=rover.localToWorld(pv(armMount));
    const rest=rover.localToWorld(V(-.167,.335,-.145));
    const tip=rest.clone();
    brush.visible=operation?.method==='brush';
    for(const claw of claws)claw.visible=!brush.visible;
    let opening=.04;
    if(operation){
      const {defect,method,progress}=operation;
      const at=pv(target(s,defect));
      const contact=at.clone().add(V(0,method==='brush'?.055:.18,0));
      if(method==='brush'){
        if(progress>.25 && progress<.78){
          contact.z+=Math.sin((progress-.25)*39)*defect.span*.44;
        }
        tip.lerp(contact,Math.min(1,progress/.25,(1-progress)/.22));
      }else{
        opening=progress<.42?.195:progress<.52?.195-(progress-.42)*.35:.16;
        if(progress<.52)tip.lerp(contact,Math.min(1,progress/.36));
        else {
          const lift=(progress-.52)/.48;
          const stow=rover.localToWorld(V(0,.52,-.15));
          tip.copy(contact).lerp(stow,lift);
          tip.y+=Math.sin(lift*Math.PI)*.23;
          defects.get(defect.id).position.copy(tip).sub(contact);
        }
      }
    }
    claws[0].position.x=-opening;claws[1].position.x=opening;
    endEffector.position.copy(tip);
    piston.position.copy(base).lerp(tip,.5);
    piston.scale.y=Math.max(.001,base.distanceTo(tip));
    piston.quaternion.setFromUnitVectors(up,tip.clone().sub(base).normalize());
  }
  function draw(state,dt,time){
    const {distance,angle,steer,speed,mode,orbit,pitch}=state;
    rover.position.copy(pv(section(s,distance,angle,s.radius-.012)));
    rover.rotation.set(0,heading(s,distance)+steer*.48,angle,'YXZ');
    rover.updateMatrixWorld(true);
    drawCleanup(state);
    for(const w of wheels)w.rotation.x+=speed*dt/.11;
    shadow.position.copy(pv(section(s,distance,angle,s.radius-.009)));
    shadow.rotation.set(-Math.PI/2,0,angle,'ZYX');
    if(time-lastTime>.075){
      const pts=[];
      const rear=rover.localToWorld(V(0,.148,-.318));
      pts.push(rear);
      const tail=Math.min(6.8,distance+1.95);
      for(let a=.24;a<=tail;a+=.29){
        const d=distance-a;
        pts.push(pv(section(s,d,angle*Math.exp(-a*4)+Math.sin(d*4)*.085,s.radius-.023)));
      }
      cable.geometry.dispose();
      cable.geometry=new T.TubeGeometry(new T.CatmullRomCurve3(pts),pts.length*2,.013,6,false);
      lastTime=time;
    }
    const eye=rover.localToWorld(V(0,.405,.232));
    const onboard=mode==='onboard';
    const yaw=heading(s,distance)+steer*.48+orbit;
    const forward=V(Math.sin(yaw),pitch,Math.cos(yaw));
    if(onboard) sensorHeading.copy(forward).normalize();
    else sensorHeading.copy(rover.localToWorld(V(0,.405,1.232))).sub(eye).normalize();
    const chase=V(Math.sin(yaw)*-1.69+.46, Math.min(1.28-rover.position.y,.74)+pitch*.35,Math.cos(yaw)*-1.69);
    const desired=onboard?eye:rover.position.clone().add(chase);
    const localCenter=pv(section(s,entryAtZ(s,desired.z),0,0));
    const radial=desired.clone().sub(localCenter);radial.z=0;
    if(radial.length()>s.radius-.12) desired.copy(localCenter.add(radial.setLength(s.radius-.12)));
    const focus=onboard?eye.clone().add(forward.multiplyScalar(3)):rover.position.clone().add(V(Math.sin(yaw)*1.5,.41+pitch*.9,1.55));
    const smooth=rig?1-Math.exp(-dt*8):1;
    camera.position.lerp(desired,smooth);look.lerp(focus,smooth);
    camera.up.lerp(V(onboard?-Math.sin(angle)*.49:0,1,0),smooth);
    camera.lookAt(look);camera.updateMatrixWorld();rig=true;
    rover.visible=!onboard || camera.position.distanceTo(eye)>.29;
    head.position.copy(eye);aim.position.copy(rover.localToWorld(V(0,.61,4)));
    fill.position.copy(rover.position).add(V(-.12,.66,-.64));
    waterMat.uniforms.time.value=time;waterMat.uniforms.light.value.copy(eye);
    const p=rain.geometry.attributes.position;
    for(let i=0;i<p.count;i++){
      const d=.7+i*(s.length-.9)/p.count;
      const f=(time*(.61+(i%4)*.17)+i*.427)%1;
      const height=s.radius*1.92*(1-f);
      const pos=section(s,d,2.93+(i%4)*.11,s.radius-.10);
      p.setXYZ(i,pos[0],height,pos[2]);
    }
    p.needsUpdate=true;
    streaks.forEach((jet,i)=>jet.material.opacity=.29+.16*Math.sin(time*17+i*1.9));
    renderer.render(scene,camera);
  }
  function visible(defect){
    const origin=rover.localToWorld(V(0,.405,.232));
    const direction=pv(target(s,defect)).sub(origin);
    const length=direction.length();
    if(length>sensorRange || sensorHeading.dot(direction.normalize())<.64) return null;
    los.set(origin,direction);
    los.far=length-.045;
    const own=defect.kind==='object'||defect.obstruction===1;
    const obstacles=blockers.filter(o=>o.parent.visible && (!own||Math.abs(o.position.z-target(s,defect)[2])>.55));
    return los.intersectObjects([pipe,...obstacles],false).length ? null : length;
  }
  function project(defect){
    const p=pv(target(s,defect));
    const diff=p.clone().sub(camera.position);
    if(diff.dot(camera.getWorldDirection(V()))<=0)return null;
    los.set(camera.position,diff.clone().normalize());los.far=diff.length()-.08;
    const obstacles=blockers.filter(o=>o.parent.visible && Math.abs(o.position.z-target(s,defect)[2])>.55);
    if(los.intersectObjects([pipe,...obstacles],false).length)return null;
    p.project(camera);
    return Math.abs(p.x)<.96 && Math.abs(p.y)<.90 && p.z<1 ? [(p.x+1)*50,(1-p.y)*50] : null;
  }
  function capture(){
    renderer.render(scene,camera);
    return renderer.domElement;
  }
  return {build,draw,visible,project,capture,dispose(){observer.disconnect();renderer.dispose();}};
}
