// Map coordinates are metres (north, east). The editing buffer is separate
// from the 20 m performance metric and the flight controller.
export const RADIUS = 40;
export const LOCAL_ARC = 2 * RADIUS;
export const WINDOW = 25;
const MAX_SAMPLES = 2048;
const EPS = 1e-7;
const dist = (a,b) => Math.hypot(a[0]-b[0], a[1]-b[1]);
const lerp = (a,b,u) => [a[0]+u*(b[0]-a[0]), a[1]+u*(b[1]-a[1])];
const clamp = (x,l,h) => Math.min(h, Math.max(l,x));
const cross = (x,y,u,v) => x*v-y*u;
const arc = points => {
  const s = new Float64Array(points.length);
  for(let i=1;i<s.length;i++) s[i]=s[i-1]+dist(points[i],points[i-1]);
  return s;
};

// Closest earlier location to the goal, excluding the contiguous tail.
// Clip the last eligible segment instead of testing only sampled vertices.
export function previousLeg(path) {
  const end=path.at(-1);
  let remaining=LOCAL_ARC, gap=Infinity, nearest=null;
  for(let i=path.length-2;i>=0;i--){
    const a=path[i], b=path[i+1], len=dist(a,b);
    const limit=1-Math.max(0,remaining)/(len||1);
    remaining-=len;
    if(limit<0 || len<EPS)continue;
    const u=((b[0]-a[0])*(end[0]-a[0])+(b[1]-a[1])*(end[1]-a[1]))/(len*len);
    const q=lerp(a,b,clamp(u,0,limit)), d=dist(q,end);
    if(d<gap){gap=d;nearest=q;}
  }
  return {gap,nearest};
}

// Closest pair between segments i and j. Each segment is parameterized by
// metres (u,v). The old part of the corridor satisfies v-u >= gap. The
// constrained minimum is on one of the four rectangle edges, on the extra
// diagonal v-u=gap, or at a segment intersection. Check intersections at
// *all* arc separations, so a tiny loop cannot evade the clearance check.
function contact(p,s,i,j) {
  const a=p[i], b=p[i+1], c=p[j], d=p[j+1];
  const la=s[i+1]-s[i], lb=s[j+1]-s[j];
  const ax=(b[0]-a[0])/la, ay=(b[1]-a[1])/la;
  const bx=(d[0]-c[0])/lb, by=(d[1]-c[1])/lb;
  const x=c[0]-a[0], y=c[1]-a[1];
  const det=cross(ax,ay,bx,by), dot=ax*bx+ay*by;
  if (j===i+1) {
    if(dot<0 && Math.abs(det)<1e-8) return {i,j,kind:'cross'};
  } else if(Math.abs(det)>1e-10) {
    const u=cross(x,y,bx,by)/det, v=cross(x,y,ax,ay)/det;
    if(u>=-EPS && u<=la+EPS && v>=-EPS && v<=lb+EPS) return {i,j,kind:'cross'};
  } else if(Math.abs(cross(x,y,ax,ay))<EPS) {
    const t=x*ax+y*ay, end=t+lb*dot;
    if(Math.min(t,end)<=la+EPS && Math.max(t,end)>=-EPS) return {i,j,kind:'cross'};
  }
  const gap = LOCAL_ARC - (s[j]-s[i]);
  if (gap>lb+EPS) return null;
  let best=(RADIUS-1e-5)**2, hit=null;
  function test(u,v){
    const dx=x+bx*v-ax*u, dy=y+by*v-ay*u, d2=dx*dx+dy*dy;
    if(d2<best) {
      best=d2;
      hit={i,j,u:u/la,v:v/lb,dx,dy,kind:'near'};
    }
  }
  const pa=x*ax+y*ay, pb=x*bx+y*by;
  test(0,clamp(-pb,Math.max(0,gap),lb));
  test(clamp(pa+lb*dot,0,Math.min(la,lb-gap)),lb);
  if(gap+la<=lb) test(la,clamp(la*dot-pb,Math.max(0,gap+la),lb));
  if(gap<=0) test(clamp(pa,0,Math.min(la,-gap)),0);
  const lo=Math.max(0,-gap), hi=Math.min(la,lb-gap);
  if(lo<=hi) {
    const rx=bx-ax, ry=by-ay;
    const u=clamp(-((x+bx*gap)*rx+(y+by*gap)*ry)/(rx*rx+ry*ry||1),lo,hi);
    test(u,u+gap);
  }
  return hit;
}

function boxes(p,size) {
  const groups=[];
  for(let a=0;a<p.length-1;a+=size) {
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    const b=Math.min(a+size,p.length-1);
    for(let i=a;i<=b;i++) {
      const [x,y]=p[i];
      x0=Math.min(x0,x);x1=Math.max(x1,x);
      y0=Math.min(y0,y);y1=Math.max(y1,y);
    }
    groups.push({a,b,x0,x1,y0,y1});
  }
  return groups;
}

// A small block index skips distant route sections on every pointer move.
export function conflict(p, tailOnly=false) {
  if(p.length<2)return null;
  const s=arc(p), blocks=boxes(p,16);
  for(let j=tailOnly?p.length-2:0;j<p.length-1;j++) {
    if(s[j+1]-s[j]<EPS)return {i:j,j,kind:'duplicate'};
    const a=p[j],b=p[j+1];
    const x0=Math.min(a[0],b[0]),x1=Math.max(a[0],b[0]);
    const y0=Math.min(a[1],b[1]),y1=Math.max(a[1],b[1]);
    for(const block of blocks) {
      if(block.a>=j)break;
      const r=s[j+1]-s[block.a]<LOCAL_ARC-EPS ? EPS : RADIUS;
      if(block.x0>x1+r||block.x1<x0-r||block.y0>y1+r||block.y1<y0-r)continue;
      for(let i=block.a;i<Math.min(j,block.b);i++) {
        const t=s[j+1]-s[i]<LOCAL_ARC-EPS ? EPS : RADIUS;
        const c=p[i],d=p[i+1];
        if(Math.min(c[0],d[0])>x1+t || Math.max(c[0],d[0])<x0-t ||
           Math.min(c[1],d[1])>y1+t || Math.max(c[1],d[1])<y0-t) continue;
        const hit=contact(p,s,i,j);
        if(hit)return hit;
      }
    }
  }
  return null;
}

// A fast stroke may have both ends outside a corridor while crossing it.
// Sweep the new edge, then slide the pointer along the first wall reached.
// For a moved handle, both neighbouring edges and the fixed suffix matter.
export function movePoint(points,index,wanted,inside=()=>true) {
  const append=index===points.length;
  if(!points.length)return wanted;
  const start=append?points.at(-1):points[index];
  const trial=points.slice();
  function check(q){
    if(!inside(q))return {kind:'edge'};
    if(!append && ((index && dist(q,trial[index-1])<.12) ||
       (index+1<trial.length && dist(q,trial[index+1])<.12))) return {kind:'duplicate'};
    trial[index]=q;
    return conflict(trial,append);
  }
  function sweep(to) {
    let good=start, bad=to, hit=check(to);
    if(!hit) return {point:to};
    // The zero-length append is represented by the previous prefix.
    for(let n=0;n<21 && dist(good,bad)>0.0001;n++){
      const mid=lerp(good,bad,.5), problem=check(mid);
      if(problem){bad=mid;hit=problem;}
      else good=mid;
    }
    return {point:good,hit};
  }
  const {point,hit}=sweep(wanted);
  if(!hit || hit.kind!=='near')return point;
  const {dx,dy,i}=hit, norm=Math.hypot(dx,dy);
  if(norm<EPS)return point;
  // For an end cap use the radial projection when it can be reached directly.
  // Keep the original side even if the cursor moves beyond the centreline.
  if(append && i+1<points.length) {
    const a=points[i],b=points[i+1];
    const ex=b[0]-a[0],ey=b[1]-a[1];
    const u=clamp(((wanted[0]-a[0])*ex+(wanted[1]-a[1])*ey)/(ex*ex+ey*ey||1),0,1);
    const edge=lerp(a,b,u),ox=wanted[0]-edge[0],oy=wanted[1]-edge[1];
    const r=Math.hypot(ox,oy);
    if(r>EPS && r<RADIUS && ox*dx+oy*dy>0) {
      const radial=[edge[0]+RADIUS*ox/r,edge[1]+RADIUS*oy/r];
      if(!check(radial))return radial;
    }
  }
  // Remove the inward component. A second sweep catches another wall at
  // an inside corner, and bounds the correction to the calibrated map.
  const depth=((point[0]-wanted[0])*dx+(point[1]-wanted[1])*dy)/(norm*norm);
  const slide=[wanted[0]+depth*dx,wanted[1]+depth*dy];
  const next=sweep(slide).point;
  return dist(next,wanted)<dist(point,wanted)?next:point;
}

// Integrate the piecewise-linear path over arc length, so densely sampled
// pen motions carry no extra weight. Include every control station to keep
// a safe local fallback at corners and preserve endpoints exactly.
export function smoothRoute(controls) {
  if(controls.length<2)return controls.slice();
  const s=arc(controls), last=s.length-1, total=s[last];
  if(total<EPS || controls.length>MAX_SAMPLES)return controls.slice();
  const step=Math.max(1,total/Math.max(1,MAX_SAMPLES-controls.length));
  const sums=[[0,0]], raw=[controls[0]], stations=[0];
  for(let k=1;k<=last;k++){
    const a=controls[k-1],b=controls[k],len=s[k]-s[k-1];
    if(len<EPS)return controls.slice();
    sums.push([(a[0]+b[0])*.5*len+sums[k-1][0],(a[1]+b[1])*.5*len+sums[k-1][1]]);
    const n=Math.ceil(len/step);
    for(let m=1;m<=n;m++){
      stations.push(m===n?s[k]:s[k-1]+len*m/n);
      raw.push(m===n?b:lerp(a,b,m/n));
    }
  }
  function integral(z){
    let lo=0,hi=last;
    while(hi-lo>1){
      const mid=(lo+hi)>>1;
      if(s[mid]<z)lo=mid;else hi=mid;
    }
    const a=controls[lo],h=z-s[lo],b=lerp(a,controls[hi],h/(s[hi]-s[lo]));
    return [sums[lo][0]+h*.5*(a[0]+b[0]),sums[lo][1]+h*.5*(a[1]+b[1])];
  }
  const mean=stations.map((z,k)=>{
    const w=Math.min(WINDOW/2,z,total-z);
    if(w<EPS)return raw[k];
    const a=integral(z-w),b=integral(z+w);
    return [(b[0]-a[0])/(2*w),(b[1]-a[1])/(2*w)];
  });
  // Smoothing can cut into the opposite branch. Fade only the offending
  // neighbourhood back towards the projected geometry, then verify again.
  const path=mean.slice(), weights=new Float64Array(path.length).fill(1);
  for(let iter=0;iter<8;iter++){
    const hit=conflict(path);
    if(!hit)return path;
    for(const k of [hit.i,hit.j]){
      const z0=stations[k],z1=stations[k+1];
      for(let j=1;j<path.length-1;j++){
        const gap=Math.max(z0-stations[j],stations[j]-z1,0);
        const w=clamp((gap-WINDOW/2)/WINDOW,0,1);
        if(w>=weights[j])continue;
        weights[j]=w;
        path[j]=lerp(raw[j],mean[j],w);
      }
    }
  }
  return raw;
}
