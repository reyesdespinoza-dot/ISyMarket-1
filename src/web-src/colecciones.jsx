import React, {useEffect, useRef, useState} from "react";
import {createRoot} from "react-dom/client";
import {paperPrint, printKey} from "../web/escaparate.js";

import { shops } from "../web/galeria_datos.js";

function Gallery({vitrina,initialIndex,initialSpatial}) {
  const [index,select]=useState(initialIndex);
  const [spatial,show]=useState(initialSpatial);
  const slot=useRef(null);
  const [name,,theme,accent,items]=shops[index];
  useEffect(()=>{
    if(!spatial) return;
    const {el,dispose}=vitrina(items.map(([name,price])=>({name,price_cents:price*100})),accent);
    slot.current.replaceChildren(el);
    return ()=>{dispose();el.remove()};
  },[index,spatial,vitrina]);
  return <div className="im-exhibit">
    <div className="im-print" key={name} ref={slot}>
      {!spatial && <img className="local-print" alt="" src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(paperPrint(theme,name))}/>}
    </div>
    <div className="im-caption"><div>
      <span aria-live="polite">{name}</span>
      <a href={new URL("./facil.html?estilo=" + theme + "&arte=" + printKey(theme,name), import.meta.url).href}>Usar este estilo <span aria-hidden="true">↗</span></a>
    </div>
    <button type="button" aria-pressed={spatial} onClick={()=>show(!spatial)}>{spatial?"Ver ilustración":"Ver catálogo 3D"}</button></div>
    <div role="group" aria-label="Tiendas de ejemplo" className="im-choices">
      {shops.map(([title,label],i)=><button key={title} type="button" aria-pressed={i===index} onClick={()=>select(i)}>{label}</button>)}
    </div>
  </div>
}
export function mountGallery(host,vitrina,initialIndex=0,initialSpatial=false){
  const root=createRoot(host);
  root.render(<Gallery vitrina={vitrina} initialIndex={initialIndex} initialSpatial={initialSpatial}/>);
  return ()=>root.unmount();
}
