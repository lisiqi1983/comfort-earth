import {GlobeCamera} from '../render/camera.js';

// Project with the sender's dimensions so a different aspect ratio cannot change ranks.
export function readFrame(args) {
  const raw=args.get('vp')?.split(',');
  if(raw?.length!==9 || !raw.every(x=>x.trim() && Number.isFinite(+x)))return;
  const frame=raw.map(Number);
  const [lat,lon,dist,pitch,heading,W,H,leftPad,rightPad]=frame;
  if(Math.abs(lat)>90 || Math.abs(lon)>360 || dist<.00001 || dist>20 ||
      pitch<0 || pitch>90 || Math.abs(heading)>1e5 || W<1 || H<1 || W>32768 || H>32768 ||
      leftPad<0 || rightPad<0 || leftPad>W || rightPad>W)return;
  const camera=Object.assign(new GlobeCamera(),{lat,lon,dist,pitch,heading,W,H});
  camera.update();
  return {frame,camera,insets:{leftPad,rightPad}};
}

function point(row,col,lat,lon,elev) {
  const within=(x,a,b)=>x!=null && x.trim()!=='' && +x>=a && +x<=b;
  if(!within(row,0,720)||!within(col,0,1439)||!Number.isInteger(+row)||!Number.isInteger(+col))return;
  return {row:+row,col:+col,cityId:null,entry:null,zoneIdx:null,
    demElev:within(elev,-12000,9000)?+elev:null,
    clickLatLon:[within(lat,-90,90)?+lat:90-row/4,within(lon,-180,180)?+lon:col/4-180]};
}

export function restorePlace(args,{state,cityCompare,engine3d,overlay},selectGazetteerCity,selectCityZone,renderDnaCard) {
  const lookup=id=>/^-?[1-9]\d{0,7}$/.test(id) && (state.catalogById.get(+id) ||
    (+id<0 && overlay.gazetteerEntries?.find(e=>e.city.id===+id)?.city));
  const fly=!state.sharedFrame;
  if(args.has('compare')) {
    const parts=args.get('compare').split(',');
    if(parts.length>6)return;
    const prior=state.probe;
    try {
      for(const token of new Set(parts)){
        if(token.startsWith('p:')){
          const q=point(...token.split(':').slice(1));
          if(!q||cityCompare.hasKey(cityCompare.keyForProbe(q)))continue;
          state.probe=q;
          cityCompare.toggleCurrentProbe();
        }else{
          const c=lookup(token);
          if(!c)continue;
          const match=state.byAlias.get(c.id) || c;
          if(match.id>0)cityCompare.addCityById(match.id);
          else if(!cityCompare.hasKey(cityCompare.keyForGazetteer(match)))cityCompare.toggleGazetteerCity(match);
        }
      }
    }finally{state.probe=prior}
    if(state.compareList.length)cityCompare.openModal();
    return;
  }
  const city=lookup(args.get('id'));
  if(city) {
    selectGazetteerCity(city,fly);
    const zone=state.selectedCity?.scoredZones.find(z=>String(z.zi)===args.get('zone'));
    if(zone)selectCityZone(state.selectedCity,zone.zi,fly);
  }else if(!args.has('id')){
    const q=point(...['row','col','lat','lon','elev'].map(k=>args.get(k)));
    if(!q)return;
    state.probe=q;
    const [lat,lon]=q.clickLatLon;
    overlay.setProbe(lat,lon);
    renderDnaCard(q.row,q.col,null,null,null,q.clickLatLon,q.demElev);
    if(fly)engine3d.flyTo(lat,lon,.22,18,engine3d.heading,780);
  }
}
