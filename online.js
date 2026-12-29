import {RADIUS, LOCAL_ARC, previousLeg} from './corridor.js';
import {MapEditor, HANDLE_COUNT} from './editor.js';
import {t, onLanguageChange} from './i18n.js';
import {poseAt} from './replay.js';

const by = id => document.getElementById(id);
const meters = n => Number.isFinite(n) ? n.toFixed(1)+' m' : '—';
const post = body => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

function routeHint({reference_xy, control_xy: points, length_m}) {
  if(length_m>45*25)return t('路线较长，可能用完 45 步决策预算。','This route may exceed the 45-step limit.');
  if(Math.hypot(...points[0].map((x,i)=>points.at(-1)[i]-x))<20)
    return t('起点距终点不足 20 米，模型可能直接判停。','The start is within 20 m of the goal. The model may stop immediately.');
  const gap=previousLeg(reference_xy).gap;
  if(gap<=RADIUS+1e-4) return t(
    `终点距前段路线仅 ${gap.toFixed(1)} m，模型可能提前转向终点。`,
    `The goal is ${gap.toFixed(1)} m from an earlier leg. The UAV may turn toward it early.`);
  let lastTurn=-Infinity, traveled=0, turns=0;
  for(let i=1;i+1<points.length;i++){
    const [a,b,c]=[points[i-1],points[i],points[i+1]];
    const dx=b[0]-a[0],dy=b[1]-a[1],ex=c[0]-b[0],ey=c[1]-b[1];
    traveled+=Math.hypot(dx,dy);
    const angle=Math.abs(Math.atan2(dx*ey-dy*ex,dx*ex+dy*ey))*180/Math.PI;
    if(angle<55)continue;
    if(traveled-lastTurn<25)return t('两处急弯相距不足 25 米，飞行时可能切弯。','Sharp turns less than 25 m apart may lead to corner cutting.');
    lastTurn=traveled;turns++;
  }
  return t('固定航高约 130 m','Fixed altitude of about 130 m')+
    (turns?' · '+t('急弯 '+turns+' 处',turns+' sharp turn'+(turns===1?'':'s')):'');
}

// Flight workers on older machines may still send the original Chinese
// status strings. Translate only known messages, never expose raw exceptions.
const serverLabels = {
  '未连接服务器':'Server disconnected',
  '已有试飞任务正在运行。':'You already have a flight in progress.',
  '请求过于频繁，请稍后重试。':'Too many requests. Try again shortly.',
  '试用额度已用完，请稍后再试。':'The trial limit has been reached. Please try again later.',
  '当前没有空闲显卡，请稍后再试。':'No GPU is available right now. Please try again later.',
  '试飞超时，请重新提交。':'The flight timed out. Start again.',
  '请求来源不受支持。':'This site cannot access the flight service.',
  '暂时无法连接推理服务。':'The inference service is currently unavailable.',
  '手绘路线需要 2 到 512 个控制点。':'Use 2 to 512 control points.',
  '路线起终点须与控制点一致。':'The route and controls must share the same endpoints.',
  [`路线走廊半径须为 ${RADIUS} 米。`]:`The corridor radius must be ${RADIUS} m.`,
  '路线不能自交或原路折返。':'Avoid crossings and retracing the route.',
  [`沿路线相隔至少 ${LOCAL_ARC} 米的两点，直线距离须达到 ${RADIUS} 米。`]:`Keep separate branches at least ${RADIUS} m apart.`,
  '正在重新校准初始位置':'Calibrating the starting position…',
  '正在飞往下一航点':'Flying to the next waypoint',
  '正在准备地图和机载相机':'Preparing the map and onboard camera…',
  '正在预测 C、G、R 并规划航点':'Estimating C, G and R and planning the next waypoint…',
  '位置须为有效的平面坐标。':'Choose a valid position on the map.',
  '请将路线移到地图边框以内，为起终点标记留出空间。':'Move the route inward to leave space for the start and goal markers.',
  '请将无人机放在当前地图范围内。':'Place the UAV inside the current map.',
  '请选择单步推演或完整试飞。':'Choose a single step or a full flight.',
  '手绘路线需要 2 到 2048 个点。':'Draw a route with 2 to 2,048 points.',
  [`路径敏感性测试需要 ${HANDLE_COUNT} 个中间航点。`]:`A sensitivity test requires ${HANDLE_COUNT} intermediate waypoints.`,
  '路径敏感性测试的起点和终点必须固定。':'Keep the start and goal fixed for a sensitivity test.',
  '请绘制一条有长度的路线。':'Draw a route with two or more distinct points.',
  '请输入有效的任务和地图编号。':'Select a valid task and map.',
  '当前地图尚未开放试飞。':'Test flights are unavailable on this map.',
  '推理服务初始化失败，请检查仿真服务日志。':'The model failed to load. Check the simulation logs.',
  '当前试飞任务较多，请稍后重试。':'The queue is full. Try again later.',
  '正在预热模型':'Warming up the model…',
  '等待仿真':'Waiting for the simulator…',
  '已排队，等待同一网络的上一条任务完成。':'Queued until the previous flight on this network finishes.',
  '同一网络已有一条任务排队，请稍后再试。':'This network already has a flight queued. Please try again later.',
  '推理服务初始化失败。':'The inference service failed to start.',
  '正在准备导航地图':'Preparing the navigation map…',
  '仿真未完成，请检查场景和推理服务。':'The simulation stopped. Check the scene and inference service.',
  '任务内容为空或过大，请简化路线。':'Check the route and simplify it if needed.',
  '任务不存在或已过期。':'This flight is unavailable or has expired.',
  '找不到该任务的资源。':'Flight data is unavailable.',
  '请求格式有误，请重新提交。':'Invalid request. Try again.',
  '找不到该帧图像。':'Frame unavailable.',
  '点击连接以启动 Town05 和模型。':'Connect to launch Town05 and load the model.',
  '请使用在线版启动脚本连接实验室。':'Use the online launcher to connect.',
  '正在连接实验室服务器…':'Connecting to the server…',
  '正在启动 Town05 仿真场景…':'Starting Town05…',
  '场景已就绪，正在加载模型…':'Scene ready. Loading the model…',
  '连接已结束，请检查实验室网络及启动窗口的日志。':'Disconnected. Check the network and launch log.',
  '服务已休眠，点击重新连接。':'Service idle. Select Connect to resume.',
  '请使用本机演示页访问。':'Use the local demo page.',
  '路线过长':'The route is too long.',
  '启动失败，请检查 SSH 和服务文件。':'Could not start the service. Check SSH and server files.',
  '请从启动网页脚本进入实验台。':'Open the demo using the launcher.'
};
function message(text) {
  return Object.hasOwn(serverLabels,text) ? t(text.replace("实验室服务器", "服务器").replace("连接实验室", "连接服务器").replace("实验室网络", "网络"),serverLabels[text]) :
    t('请求失败，请重试。','Request failed. Try again.');
}
// No meta tag: local demo with its own bridge. Empty tag: static Pages site.
// An API origin is supplied at build time, never through a visitor's URL.
export function flightGateway(setting, pageOrigin, transport='') {
  const shared = setting !== null;
  let origin = shared ? null : pageOrigin;
  if (setting) {
    try {
      const parsed = new URL(setting);
      // The SSH-only preview runs entirely on loopback. A published page
      // must never direct visitors to a service running on their computer.
      const sshPreview = pageOrigin === 'http://127.0.0.1:8794' &&
        parsed.origin === 'http://127.0.0.1:48792';
      if ((parsed.protocol === 'https:' || sshPreview) && !parsed.username && !parsed.password &&
          parsed.pathname === '/' && !parsed.search && !parsed.hash) origin = parsed.origin;
    } catch { /* Keep the static viewer available if configuration is invalid. */ }
  }
  const unavailable = shared && !origin;
  const poll = shared && !unavailable &&
    (transport === 'poll' || /\.(?:trycloudflare\.com|ngrok-free\.(?:app|dev))$/.test(new URL(origin).hostname));
  // Preserve the local bridge's same-origin checks. Only the remote gateway
  // uses a job ticket instead of the original local session.
  const options = shared ? {cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'}
    : {cache:'no-store'};
  async function api(endpoint,init={}) {
    if (unavailable || (shared && !['health','jobs'].includes(endpoint))) throw new Error('未连接服务器');
    const response = await fetch(origin+'/api/'+endpoint,{...options,...init,
      headers:{Accept:'application/json',...init.headers},signal:AbortSignal.timeout(15000)});
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || (response.status===429?'当前试飞任务较多，请稍后重试。':'请求失败'));
    return data;
  }
  function session({id,token}) {
    if (unavailable || typeof id!=='string' || !/^[a-z0-9_-]+$/i.test(id) ||
        (shared && (typeof token!=='string' || !token))) throw new Error('任务不存在或已过期。');
    const prefix='/api/jobs/'+id;
    function signed(path) {
      const url=new URL(path,origin);
      if(shared) url.searchParams.set('ticket',token);
      return url.href;
    }
    return {
      events: signed(prefix+'/events'),
      open() {
        return poll ? new PollFeed(signed(prefix+'/poll'),options) : new EventSource(this.events);
      },
      image(path) {
        if(!path)return null;
        if (typeof path!=='string' || !path.startsWith(prefix+'/') ||
            !/^[a-z0-9_.-]+\.(?:jpe?g|png)$/i.test(path.slice(prefix.length+1))) {
          throw new Error('找不到该帧图像。');
        }
        return signed(path);
      },
      cancel() {
        fetch(signed(prefix),{...options,method:'DELETE',keepalive:true}).catch(()=>{});
      }
    };
  }
  return {shared,unavailable,api,session};
}

// Quick Tunnels buffer event streams. Read the same ordered events in short
// batches instead; a retry always starts at the last delivered event ID.
class PollFeed extends EventTarget {
  constructor(url,options) {
    super();
    this.url=new URL(url);
    this.options=options;
    this.cursor=0;
    this.readyState=0;
    this.retry=500;
    this.timer=setTimeout(()=>this.read(),0);
  }
  close() {
    this.readyState=2;
    clearTimeout(this.timer);
    this.request?.abort();
  }
  fail() {
    this.close();
    this.onerror?.();
  }
  async read() {
    if(this.readyState===2)return;
    const start=performance.now();
    const request=this.request=new AbortController();
    // The server holds a request for at most eight seconds.
    const timeout=setTimeout(()=>request.abort(),18000);
    this.url.searchParams.set('cursor',this.cursor);
    let batch;
    try {
      const r=await fetch(this.url.href,{...this.options,mode:'cors',headers:{Accept:'application/json'},signal:request.signal});
      if(this.readyState===2)return;
      if(!r.ok) {
        if(r.status>=400 && r.status<500 && ![408,429].includes(r.status))return this.fail();
        throw new Error('Retry poll');
      }
      batch=await r.json();
    } catch {
      if(this.readyState===2)return;
      this.readyState=0;
      this.onerror?.();
      if(this.readyState!==2)this.timer=setTimeout(()=>this.read(),this.retry);
      this.retry=Math.min(this.retry*2,8000);
      return;
    } finally {
      clearTimeout(timeout);
      this.request=null;
    }
    if(this.readyState===2)return;
    if(this.readyState===0) {
      this.readyState=1;
      this.retry=500;
      this.onopen?.();
    }
    // A missing ID or an end without a terminal result must not leave the UI busy.
    if(!Array.isArray(batch?.events) || typeof batch.finished!=='boolean')return this.fail();
    for(const row of batch.events) {
      if(this.readyState===2)return;
      if(!Number.isSafeInteger(row?.id) || row.id<1)return this.fail();
      if(row.id<=this.cursor)continue;
      if(row.id!==this.cursor+1 || typeof row.event!=='string' || !row.data)return this.fail();
      this.cursor=row.id;
      this.dispatchEvent(new MessageEvent(row.event,{data:JSON.stringify(row.data),lastEventId:String(row.id)}));
      if(row.event==='done' || row.event==='failed')return this.close();
    }
    if(this.readyState===2)return;
    if(batch.finished)return this.fail();
    this.timer=setTimeout(()=>this.read(),Math.max(0,300-(performance.now()-start)));
  }
}

// Maintain a short playout buffer, using the actual simulation clock. Flight
// seconds need not advance at the same speed as the browser clock. A model
// pause must neither add artificial motion nor produce a burst on return.
export class FlightClock {
  constructor(ideal=false) {this.ideal=ideal;this.t=0;this.rate=.8;this.wall=null;this.sample=null;this.head=0;}
  receive(t,now) {
    const dt=t-this.head, lag=(now-this.sample)/1000;
    if (this.sample!==null && dt>0 && lag>.04 && lag<.85)
      this.rate=.8*this.rate+.2*Math.min(1.8,Math.max(.15,dt/lag));
    this.sample=now;
    this.head=Math.max(t,this.head);
  }
  tick(now,drain=false) {
    const dt=this.wall===null?0:Math.max(0,Math.min((now-this.wall)/1000,.1));
    this.wall=now;
    const gap=this.head-this.t;
    if (gap<1e-7) return this.t=this.head;
    // Ideal samples are entire legs. Even during drain, play them at 1x.
    if (this.ideal) return this.t=Math.min(this.head,this.t+dt);
    const waiting=now-this.sample>480;
    const speed=drain||waiting ? Math.max(1,this.rate) : this.rate*Math.max(.22,Math.min(2.5,1+(gap-.32)*1.85));
    this.t=Math.min(this.head,this.t+dt*speed);
    if(gap>2.5) this.t=this.head-.35;
    return this.t;
  }
}

// Interpolate at about 1 m spacing so a sharp turn and a long leg are not
// counted equally when estimating the displayed in-corridor percentage.
export function appendPose(live,p) {
  const last=live.poses.at(-1);
  if(p[0]<last[0])return;
  if(p[0]===last[0]) {
    live.poses[live.poses.length-1]=p;
    return;
  }
  if(live.control_mode==='ideal') {
    // Remember real waypoint boundaries before inserting the 1 m samples.
    // The displayed time (not network time) determines whether we can fly through.
    (live.legs ??= []).push({
      start:last[0], end:p[0], receivedAt:live.shown ?? 0,
      meanSpeed:Math.hypot(p[1]-last[1],p[2]-last[2])/(p[0]-last[0]),
    });
    const n=Math.min(2048,Math.ceil(Math.hypot(p[1]-last[1],p[2]-last[2],p[3]-last[3])));
    for(let i=1;i<n;i++){
      const t=last[0]+(p[0]-last[0])*i/n;
      const pose=poseAt([last,p],t);
      live.poses.push([t,...pose.position,...pose.orientation]);
    }
  }
  live.poses.push(p);
}

export function mountLab(view) {
  const meta=document.querySelector('meta[name="ponder-api"]');
  const transport=document.querySelector('meta[name="ponder-transport"]')?.content;
  const gateway=flightGateway(meta?.content??null,location.origin,transport);
  const {api,shared,unavailable}=gateway;
  const shell=by('workbench'), selector=by('route-trigger'), connect=by('lab-connect');
  shell.classList.toggle('public-demo',shared);
  shell.classList.toggle('no-gateway',unavailable);
  const modes=[...document.querySelectorAll('[data-lab]')];
  const photo=by('lab-photo'), photoText=photo.querySelector('span');
  const note=document.querySelector('.footage-panel .panel-inline-note');
  let mode='replay', base, baseUrl, editing=false, busy=false, live=null, health={}, polling=0;
  let serial=0, job=null, feed=null, idFrame=0, clock, dirty=false;
  let tip='', reconnectTimer=0, waitingTimer=0, pending='';
  let editor;
  // Store formatters rather than rendered text so a language switch keeps
  // the current job, playback cursor, edits and connection untouched.
  let labelText=()=>'', detailText=()=>'';
  function renderStatus() {
    by('lab-status').textContent=labelText();
    by('lab-progress').textContent=detailText();
  }
  function status(label,detail=()=>'') {
    labelText=label;
    detailText=detail;
    renderStatus();
  }
  function stepCount(count) {
    return t(count+' 次决策',count+(count===1?' decision':' decisions'));
  }
  function progress() {
    const steps=stepCount(live.decisions.length);
    if(live.control_mode!=='ideal')return t('实飞 ','Flight ')+live.shown.toFixed(1)+' s  ·  '+steps;
    const inference=live.decisions.reduce((sum,d)=>sum+(Number(d.predict_wall_seconds)||0),0);
    return t('演示 ','Demo ')+live.shown.toFixed(1)+' s  ·  '+
      t('累计推理 ','Inference ')+inference.toFixed(1)+' s  ·  '+steps;
  }
  function controls() {
    const on=mode!=='replay', data=on && editor?.getData();
    const ideal=on && (live?.control_mode ?? health.control_mode ?? 'ideal')==='ideal';
    const hz=shell.querySelector('.lab-hz');
    hz.textContent=ideal?t('航点插值','Waypoints'):t('5 Hz · 插值','5 Hz · Interpolated');
    hz.title=ideal?t('航点间的运动由浏览器插值演示','The browser interpolates motion between waypoints')
      :t('每秒采样 5 次，浏览器插值显示','Five pose samples per second with interpolation');
    by('stat-time').previousElementSibling.textContent=ideal?t('演示时长','Demo time'):t('实飞用时','Flight time');
    by('path-label').textContent=ideal?t('插值路径','Interpolated path'):t('实飞路径','Flight path');
    by('speed-label').textContent=ideal?t('演示速度','DEMO SPD'):t('速度','SPD');
    shell.classList.toggle('editing',editing);
    shell.classList.toggle('computing',busy);
    shell.classList.toggle('no-motion',on&&!live?.report.flight_seconds);
    by('lab-bar').hidden=photo.hidden=connect.hidden=!on;
    if(note)note.hidden=on;
    photoText.textContent=t('不可用','Unavailable');
    by('map-edit').hidden=!editing;
    by('map-edit').inert=busy;
    selector.disabled=busy || !base;
    for (const b of modes) {
      b.setAttribute('aria-pressed',String(b.dataset.lab===mode));
      b.disabled=busy;
    }
    by('lab-cancel').hidden=!busy;
    by('lab-back').hidden=editing||busy;
    by('lab-preview').hidden=by('lab-step').hidden=busy || mode!=='step';
    by('lab-run').hidden=busy;
    by('lab-run').textContent=mode==='sensitivity'
      ? (editing?t('开始测试','Start test'):t('再次测试','Run again'))
      : mode==='draw'?(editing?t('开始试飞','Start flight'):t('再次试飞','Fly again')):t('连续试飞','Full flight');
    const advanced=live?.report.terminal_reason==='step_complete';
    by('lab-preview').textContent=advanced?t('预测下一步','Next waypoint'):t('计算下一步','Plan next step');
    by('lab-step').textContent=advanced?t('再飞一步','Fly next step'):t('执行一步','Fly one step');
    by('lab-step').title=t('重新观测并飞行一步','Observe again and fly one step');
    by('lab-back').textContent=t('返回编辑','Edit');
    by('lab-cancel').textContent=t('停止任务','Stop');
    for(const b of ['lab-preview','lab-step','lab-run']) by(b).disabled=unavailable||!data?.valid||busy;
    const ready=health.ok&&!health.warming;
    connect.dataset.kind=ready?'ok':health.starting||health.warming?'wait':'off';
    if(shared) {
      connect.disabled=true;
      connect.textContent=unavailable||health.ok===false?t('未连接服务器','Server disconnected')
        :health.warming?t('预热中','Warming up'):ready?t('服务在线','Online'):t('检查中','Checking');
      connect.title=connect.textContent;
      return;
    }
    connect.textContent=ready?t('服务在线','Online'):health.warming?t('模型预热中','Warming up'):
      health.starting?t('正在连接','Connecting'):t('连接服务器','Connect');
    connect.disabled=!!(busy||health.starting||health.warming);
    connect.title=ready?t('断开仿真并释放 GPU','Disconnect and release the GPU'):
      health.message?message(health.message):t('连接服务器并预热模型','Connect and load the model');
  }
  function instructions() {
    if (!editing || busy) return;
    if(unavailable) return status(()=>message('未连接服务器'),
      ()=>mode==='step'?t('可调整无人机位置','You can reposition the UAV.'):
        t('可在地图上编辑路线','You can edit the route on the map.'));
    status(()=> mode==='step'?t('从当前位置推演下一步','Plan from the selected position'):
        t(`走廊半径 ${RADIUS} m · 自动避让与平滑`,`${RADIUS} m radius · Auto-adjust & smooth`),
      ()=>{
        if(tip)return message(tip);
        const data=editor.getData();
        if(!data.valid)return data.reason;
        return mode==='step'?'':routeHint(data);
      });
  }
  function clearStats() {
    for(const el of document.querySelectorAll('.summary-ribbon dd')) el.textContent='—';
    by('stat-ne').className='';
  }
  function update(data) {
    controls();
    tip='';
    instructions();
    by('stat-length').textContent=meters(data.length_m);
  }
  function setup(reset=true) {
    if(!base || mode==='replay') return;
    view.clear();
    editing=true;
    live=null;
    shell.dataset.work=mode;
    clearStats();
    controls();
    if (reset) editor.configure({mode,replay:base,imageUrl:new URL('vsim_raw.jpg',baseUrl).href});
    else update(editor.getData());
  }
  async function changeMode(next) {
    if(busy||!base||mode===next||shell.getAttribute('aria-busy')==='true') return;
    view.stop();
    if(mode==='replay' && !await view.prepareEditor()) return;
    mode=next;
    if(mode==='replay') {
      editing=false;
      live=null;
      clearTimeout(polling);
      delete shell.dataset.work;
      controls();
      view.restore();
    } else {
      setup();
      check();
    }
  }

  async function check() {
    clearTimeout(polling);
    if (mode==='replay' || unavailable) return;
    if(shared && document.hidden){
      polling=setTimeout(check,60000);
      return;
    }
    try {health=await api('health');}
    catch {health={ok:false,message:shared?'暂时无法连接推理服务。':'请从启动网页脚本进入实验台。'};}
    if(mode==='replay')return;
    controls();
    if(pending && health.ok) {
      const which=pending;pending='';
      await submit(which);
    } else if (pending && !health.starting) {
      pending=''; busy=false;
      controls();
      const reason=health.message;
      status(()=>t('无法连接推理服务','Inference service unavailable'),()=>reason?message(reason):t('请重试连接','Try connecting again.'));
    } else if(pending) status(()=>health.message?message(health.message):t('正在准备仿真服务…','Starting simulator…'),
      ()=>t('正在加载模型，请稍候。','Loading the model. This may take a moment.'));
    else if(!busy && editing && !health.ok && health.message) {
      tip=health.message;instructions();
    } else if(!busy && editing && health.ok && tip) {
      tip='';instructions();
    }
    clearTimeout(polling);
    if(mode!=='replay') polling=setTimeout(check,shared?(health.ok?120000:30000):health.warming||health.starting?1800:8000);
  }
  async function connection() {
    if(shared||busy) return;
    try {
      connect.disabled=true;
      const close=!!health.ok;
      if(close && !confirm(t('结束当前仿真会话并释放 GPU？当前任务的图片将不再可用。',
        'End the simulation and release the GPU? Images from this session will become unavailable.'))) return;
      if(!close && health.warming===false && health.ok===false && health.maps) await api('disconnect',post({}));
      await api(close?'disconnect':'connect',post({}));
      await check();
    } catch {status(()=>t('服务器连接失败','Connection failed'),()=>t('请检查网络和启动日志。','Check the network and launch log.'));}
    finally {controls();}
  }
  function clearFeed() {
    feed?.close();feed=null;
    clearInterval(waitingTimer);waitingTimer=0;
    clearTimeout(reconnectTimer);reconnectTimer=0;
    cancelAnimationFrame(idFrame);idFrame=0;
  }
  function abort(reason) {
    serial++;
    clearFeed();
    pending='';
    job?.cancel();
    job=null;
    busy=false;
    if(!editing)setup(false);
    controls();
    status(reason);
  }
  function showFrame(now,drain=false) {
    const seconds=clock.tick(now,drain);
    if (dirty||seconds!==live.shown) {
      live.shown=seconds;
      view.frame(seconds,dirty);
      dirty=false;
      detailText=progress;
      by('lab-progress').textContent=progress();
      by('stat-time').textContent=seconds.toFixed(1)+' s';
    }
  }
  function frame(now) {
    if(!live||!busy)return;
    showFrame(now);
    idFrame=requestAnimationFrame(frame);
  }
  function ready(payload) {
    if(live)return;
    clearInterval(waitingTimer);waitingTimer=0;
    const {reference_xy,start_pose,reference_plane_z,map_plane_ned_z,world_xy_to_pixel,size_px}=payload;
    const ideal=payload.control_mode==='ideal';
    editing=false;
    live={online:true,control_mode:ideal?'ideal':'physics',shown:0,scene:base.scene,
      reference_xy,reference_plane_z,map_plane_ned_z,pose_hz:ideal?null:5,
      vsim:{world_xy_to_pixel,size_px,reference_plane_z:map_plane_ned_z,path:job.image(payload.vsim)},
      poses:[[0,...start_pose.position,...start_pose.orientation]],decisions:[],camera:[],
      model:{device:'GPU'},report:{flight_seconds:0,reference_length_m:payload.length_m}};
    clock=new FlightClock(ideal);
    controls();
    clearStats();
    by('stat-length').textContent=meters(payload.length_m);
    view.start(live,new URL('vsim_raw.jpg',baseUrl).href);
    dirty=true;
    idFrame=requestAnimationFrame(frame);
  }
  function pushPose(p) {
    if(p[0]<live.poses.at(-1)[0])return;
    appendPose(live,p);
    live.report.flight_seconds=p[0];
    clock.receive(p[0],performance.now());
    if(clock.ideal)dirty=true;
  }
  function pushDecision(d) {
    if(live.decisions.some(x=>x.index===d.index))return;
    live.decisions.push({...d,observation:job.image(d.image)});
    dirty=true;
    by('stat-calls').textContent=stepCount(live.decisions.length)+' · GPU';
  }
  function finish(report) {
    job=null;
    if(!live||report.terminal_reason==='cancelled')return abort(()=>t('已停止任务','Flight stopped'));
    // The GPU can finish before the browser. Finish the remaining legs smoothly.
    if(clock.head-clock.t>1e-6){
      clearFeed();
      if(clock.ideal)status(()=>t('计算完成，正在演示剩余航段','Inference complete. Playing remaining waypoints…'),progress);
      const generation=serial;
      const flush=now=>{
        if(generation!==serial)return;
        showFrame(now,true);
        if(clock.t<clock.head-1e-6) idFrame=requestAnimationFrame(flush);
        else finish(report);
      };
      idFrame=requestAnimationFrame(flush);
      return;
    }
    clearFeed();
    busy=false;
    live.report={...live.report,...report,flight_seconds:live.poses.at(-1)[0]};
    const stopped=live.decisions.at(-1)?.state==='STOP';
    const preview=report.terminal_reason==='preview';
    const step=report.terminal_reason==='step_complete';
    if(mode==='step'&&!preview) editor.setPose(live.poses.at(-1).slice(1,3));
    controls();
    view.finish(live);
    if(preview||step||!live.report.flight_seconds) {
      by('stat-ne').className='';
      by('stat-ne').textContent='—';
      if(!live.report.flight_seconds){
        by('stat-corridor').textContent='—';
        by('stat-cte-range').textContent='—';
      }
      if(stopped)by('stat-ne').textContent=meters(report.NE_m);
    }
    const verdict=()=>preview?t('已计算下一航点，飞机保持原位。','Waypoint ready. The UAV is stationary.'):
      step?t('已飞行一步，可继续推演。','Step complete.'):
      report.collision?t('检测到碰撞','Collision detected'):
      report.success_at_20m?t('已到达终点范围','Goal reached'):
      stopped?t('模型判停，未进入终点范围。','The UAV stopped outside the goal radius.'):
      report.terminal_reason==='max_steps'?t('达到步数上限','Step limit reached'):
      t('任务已结束','Flight ended');
    const duration=live.report.flight_seconds.toFixed(1), calls=live.decisions.length;
    const detail=()=>[
      preview?'':t('距终点 ','Distance to goal ')+meters(report.NE_m),
      preview?'':(clock.ideal?t('演示 ','Demo '):t('实飞 ','Flight '))+duration+' s',
      clock.ideal && Number.isFinite(report.wall_seconds)
        ?t('服务端用时 ','Server time ')+report.wall_seconds.toFixed(1)+' s':'',
      stepCount(calls)
    ].filter(Boolean).join('  ·  ');
    status(verdict,detail);
  }
  async function submit(which) {
    const data=editor.getData();
    if(!data.valid) return abort(()=>editor.getData().reason);
    const current=serial;
    const req={map_id:base.id,mode:which,start_xy:data.start_xy,reference_xy:mode==='step'?null:data.reference_xy};
    if(mode==='sensitivity'||mode==='draw'){
      req.control_xy=data.control_xy;
      req.corridor_m=RADIUS;
    }
    if(mode==='sensitivity'){
      req.sensitivity=true;
      req.start_xy=base.reference_xy[0].slice(0,2);
      req.mode='run';
    }
    try {
      const handle=gateway.session(await api('jobs',post(req)));
      if(current!==serial) return handle.cancel();
      job=handle;
      const source=feed=handle.open();
      const queued=performance.now();
      const elapsed=()=>t('已等待 ','Waiting ')+Math.floor((performance.now()-queued)/1000)+' s';
      status(()=>t('任务已提交','Flight submitted'),elapsed);
      waitingTimer=setInterval(renderStatus,1000);
      function recovered(){
        clearTimeout(reconnectTimer);reconnectTimer=0;
      }
      source.onopen=()=>{
        if(source!==feed)return;
        if(reconnectTimer)status(()=>t('已恢复连接','Reconnected'),live?progress:elapsed);
        recovered();
      };
      function listen(name,cb) {
        source.addEventListener(name,e=>{
          if(current!==serial||source!==feed)return;
          recovered();
          try {cb(JSON.parse(e.data));} catch {abort(()=>t('接收任务数据失败，请重新运行。','Cannot read flight data. Start again.'));}
        });
      }
      listen('status',s=>status(()=>message(s.message),()=>live?progress():[
        s.ahead?t('前方还有 '+s.ahead+' 个任务',s.ahead+(s.ahead===1?' flight ahead':' flights ahead')):'',
        elapsed()
      ].filter(Boolean).join('  ·  ')));
      listen('ready',ready);
      listen('pose',s=>pushPose(s.pose));
      listen('decision',pushDecision);
      listen('done',finish);
      listen('failed',s=>{job=null;abort(()=>message(s.message));});
      source.onerror=()=>{
        if(source!==feed)return;
        // Model warm-up is an active event stream with heartbeats. Only
        // time out a broken connection, never a healthy but slow startup.
        const lost=()=>abort(()=>t('连接中断，请重新运行任务。','Connection lost. Start again.'));
        if(source.readyState===2)return lost();
        status(()=>t('正在恢复数据连接…','Reconnecting…'),live?progress:elapsed);
        reconnectTimer ||= setTimeout(lost,60000);
      };
    } catch(err) {
      if(current===serial) abort(()=>message(err.message));
    }
  }
  async function start(which) {
    if(unavailable||busy||shell.getAttribute('aria-busy')==='true'||!editor.getData().valid)return;
    const current=++serial;
    if(!editing)setup(false);
    busy=true;
    controls();
    status(()=>t('正在提交任务…','Submitting flight…'));
    if(shared)return submit(which);
    try {
      health=await api('health');
      if(current!==serial)return;
      if(health.ok) return submit(which);
      if(!health.starting) {
        if(!health.connectable) {
          const reason=health.message;
          return abort(()=>reason?message(reason):t('请重新连接服务器。','Reconnect to the server.'));
        }
        await api('connect',post({}));
      }
      if(current!==serial)return;
      pending=which;
      await check();
    } catch(err){if(current===serial) abort(()=>message(err.message));}
  }
  editor=new MapEditor(by('map-edit'),{onChange:update});
  modes.forEach(b=>b.onclick=()=>changeMode(b.dataset.lab));
  by('try-step')?.addEventListener('click',()=>changeMode('step'));
  connect.onclick=connection;
  by('lab-preview').onclick=()=>start('preview');
  by('lab-step').onclick=()=>start('step');
  by('lab-run').onclick=()=>start('run');
  by('lab-cancel').onclick=()=>abort(()=>t('已请求停止任务','Stop requested.'));
  by('lab-back').onclick=()=>setup(false);
  onLanguageChange(()=>{
    if(mode==='replay')return;
    controls();
    renderStatus();
    if(busy && live)by('stat-calls').textContent=stepCount(live.decisions.length)+' · GPU';
  });
  window.addEventListener('pagehide',()=>{
    if(busy)abort(()=>t('已停止任务','Flight stopped'));
    clearTimeout(polling);
  });
  window.addEventListener('pageshow',e=>{if(e.persisted)check();});
  return {
    get busy(){return busy;},
    get online(){return mode!=='replay';},
    get editing(){return editing;},
    get locked(){return busy||editing||(mode!=='replay'&&!live?.report.flight_seconds);},
    setBase(data,url){base=data;baseUrl=url;if(mode!=='replay')setup();},
  };
}
