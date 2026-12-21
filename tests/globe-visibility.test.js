import assert from "node:assert/strict";
import test from "node:test";
import {aircraftScreenRotation, clearAircraftTarget, trafficOrder, clusterCameras, cockpitPitch, densityLimits, portraitTrackingFrame, inFrontOfCamera, validGlobeView} from "../src/globeVisibility.js";

test("reject invalid projection vectors at the cockpit, behind the eye and at infinity",()=>{
  const eye={x:100,y:1,z:1},dir={x:-1,y:0,z:0};
  assert.equal(inFrontOfCamera(eye,eye,dir),false);
  for (const x of [Infinity,-Infinity,NaN,99.5,102]) assert.equal(inFrontOfCamera({...eye,x},eye,dir),false);
  assert.equal(inFrontOfCamera({...eye,x:0},eye,dir),true);
});
test("flight transitions require valid camera coordinates, finite orientation and duration",()=>{
  const view={lon:180,lat:90,height:10000,heading:360,pitch:-90,duration:0};
  assert.ok(validGlobeView(view));
  for (const flaw of [{lon:NaN},{lat:-91},{height:0},{heading:Infinity},{pitch:92},{duration:-1}])
    assert.equal(validGlobeView({...view,...flaw}),false);
});
test("zoom reveals aircraft progressively and tracking bounds the horizon",()=>{
  for (const [width,height] of [[320,568],[844,390],[1280,860],[1920,1080]]) {
    const [world,region,city] = [15e6,1e6,15000].map(h=>densityLimits(width,height,h,false).maxVisible);
    assert.ok(world < region && region < city);
    const follow=densityLimits(width,height,10000,true);
    assert.ok(follow.maxVisible < city && follow.minSpacing>=60);
  }
});
test("Free View separates distant aircraft along the horizon without thinning overhead views", () => {
  for (const [width,height] of [[320,568],[844,390],[1280,860],[1920,1080]]) {
    const view = degrees => densityLimits(width,height,11000,false,degrees*Math.PI/180);
    const sky = view(-17), tilted = view(-40), overhead = view(-90);
    assert.ok(sky.maxVisible <= Math.ceil(width/100));
    assert.ok(sky.maxVisible < tilted.maxVisible && tilted.maxVisible < overhead.maxVisible);
    assert.ok(sky.minSpacing >= 96 && tilted.minSpacing < sky.minSpacing);
    assert.equal(sky.oblique,1);
    assert.deepEqual(overhead,densityLimits(width,height,11000,false));
    assert.equal(densityLimits(width,height,1e6,false,0).oblique,0);
  }
});

test("camera clusters join across grid boundaries, reveal at zoom and pin selection",()=>{
  const points = [{id:"a",x:59,y:4},{id:"b",x:61,y:5},{id:"c",x:100,y:10},{id:"d",x:190,y:90},{id:"bad",x:NaN,y:40}];
  assert.deepEqual([...clusterCameras(points,60)],[["a",3],["d",1]]);
  assert.deepEqual([...clusterCameras(points,32)],[["a",2],["c",1],["d",1]]);
  assert.deepEqual([...clusterCameras(points,60,"b")],[["b",1],["c",1],["d",1]]);
});

test("aircraft face their projected course in a north-up, rotated or oblique view", () => {
  const camera = {
    positionWC:{x:110,y:0,z:0}, directionWC:{x:-1,y:0,z:0},
    rightWC:{x:0,y:1,z:0}, upWC:{x:0,y:0,z:1},
  };
  const pos = {x:100,y:0,z:0};
  function angle(h,c=camera,p=pos) {
    return aircraftScreenRotation({lat:0,lon:0,heading:h},p,c) * 180 / Math.PI;
  }
  function near(a,b) { assert.ok(Math.abs(a-b)<1e-5, `${a} vs ${b}`); }
  near(angle(0),0); near(angle(45),-45); near(angle(270),90);
  const rotated = {...camera,upWC:camera.rightWC,rightWC:{x:0,y:0,z:-1}};
  near(angle(90,rotated),0);
  near(angle(0,rotated),90);
  const oblique = {...camera,positionWC:{x:106,y:0,z:-8},
    directionWC:{x:-.6,y:0,z:.8},upWC:{x:.8,y:0,z:.6}};
  near(angle(45,oblique),-Math.atan2(1,.6)*180/Math.PI);
  near(angle(0,oblique,{...pos,y:5}),Math.atan2(.4,.6)*180/Math.PI);
  near(angle(0,oblique,oblique.positionWC),0);
  near(angle(null),0);
});

test("Follow and Cockpit reserve space for the actual phone flight panel at either height", () => {
  const fov = Math.PI / 3;
  for (const [height, top, bottom] of [[568,56,222],[568,56,145],[844,70,470],[932,75,530]]) {
    const {lift, horizon, showLabel} = portraitTrackingFrame(height, top, bottom, fov);
    const y = angle => height*(1-Math.tan(angle)/Math.tan(fov/2))/2;
    assert.ok(y(lift)>top+30 && y(lift)<bottom-30);
    assert.ok(!showLabel || y(lift)>top+60);
    for (const altitude of [0,500,12000,25000]) {
      const dip = Math.acos(6371008.8 / (6371008.8+altitude));
      const apparent = y(-cockpitPitch(altitude,horizon)-dip);
      assert.ok(apparent>top+20 && apparent<bottom-38);
    }
  }
});

test("a zero-size or hidden surface never introduces a non-finite camera angle", () => {
  for (const frame of [[0,0,0,0],[NaN,10,100,1],[720,15,-45,1],[400,10,200,Infinity]]) {
    assert.deepEqual(portraitTrackingFrame(...frame),{lift:0,horizon:0,showLabel:true});
  }
  assert.equal(cockpitPitch(10000),-Math.PI/90);
  assert.equal(cockpitPitch(NaN,NaN),-Math.PI/90);
});

test("avoid clipping silhouettes on map edges and over controls while keeping all reports selectable", () => {
  const rectangles = [{left:0,right:110,top:60,bottom:104}];
  const point = (x,y) => clearAircraftTarget({x,y},320,568,rectangles,17);
  assert.equal(point(120,112),false);
  assert.equal(point(132,112),true);
  assert.equal(point(0,240),false);
  assert.equal(point(308,240),false);
  assert.equal(point(18,552),false);
  const records = Array.from({length:30},(_,i)=>({id:String(i),x:160+i,y:284}));
  const list = trafficOrder(records, new Set(["23","11"]),320,568);
  assert.equal(list.length,30);
  assert.deepEqual(list.slice(0,4).map(e=>e.id),["11","23","0","1"]);
  assert.equal(records[0].id,"0");
});
