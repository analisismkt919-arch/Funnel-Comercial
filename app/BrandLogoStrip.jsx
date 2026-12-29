'use client';
import React from 'react';
import {BRAND_GROUPS,visibleBrandGroups} from './brandCatalog.mjs';
import brandLogosData from './brandLogosData.mjs';
export default function BrandLogoStrip({session=null,brand='todas',businessType='',branches=[],className=''}){
 const visible=new Set(visibleBrandGroups(session,brand,businessType,branches));
 return <div className={`cr3-brand-strip ${className}`} aria-label="Marcas visibles"><style>{CSS}</style>{BRAND_GROUPS.filter(item=>visible.has(item.key)).map(item=><svg key={item.key} role="img" aria-label={item.label} viewBox={item.box.join(' ')} preserveAspectRatio="xMidYMid meet" style={{width:`${Math.round(item.box[2]/item.box[3]*30)}px`}}><image href={brandLogosData} width="1069" height="112"/></svg>)}</div>;
}
const CSS=`.cr3-brand-strip{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}.cr3-brand-strip svg{height:30px;max-width:135px;flex:none;display:block}@media(max-width:1100px){.cr3-brand-strip{gap:4px}.cr3-brand-strip svg{height:25px;max-width:100px}}@media(max-width:700px){.cr3-brand-strip svg{height:21px;max-width:85px}}`;
