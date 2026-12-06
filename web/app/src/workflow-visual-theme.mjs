import {usesOverlayCaption} from './layout-library/composition-render.mjs'
import {contrast} from './layout-library/accessible-theme.mjs'

const defaults={background:'#f7f9fc',ink:'#24364c',accent:'#3454a0',muted:'#53647c'}
const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16))
const hex=hex=>typeof hex==='string'&&/^#[a-f0-9]{6}$/i.test(hex)?hex.toLowerCase():null

function mix(base,accent,weight){
 const foreground=rgb(accent)
 return '#'+rgb(base).map((channel,i)=>Math.round(channel*(1-weight)+foreground[i]*weight).toString(16).padStart(2,'0')).join('')
}

export function mediaTheme(nativeLayout={}){
 const system=nativeLayout?.designProfile?.designSystem
 const colors=Object.fromEntries(Object.entries(defaults).map(([key,value])=>[
  key,hex(nativeLayout?.theme?.[key])??hex(system?.colors?.[key])??value,
 ]))
 const {background,ink,accent,muted}=colors
 const [red,,blue]=rgb(accent)
 const tone=red-blue>25?'warm':blue-red>25?'cool':'neutral'
 const surface=mix(background,ink,.035),accentSurface=mix(background,accent,.095)
 const light=contrast('#000000',background)>=contrast('#ffffff',background)
 const fallbackInk=light?'#000000':'#ffffff'
 const nodeInk=Math.min(contrast(ink,surface),contrast(ink,accentSurface))>=4.5?ink:fallbackInk
 const route=contrast(accent,background)>=3?accent:fallbackInk
 const secondaryRoute=contrast(muted,background)>=3?muted:fallbackInk
 const serif=(nativeLayout?.theme?.fontFamily??system?.typography?.fontFamily)==='serif'
 const font=serif?'Noto Serif CJK SC':'Noto Sans CJK SC'
 return {...colors,tone,surface,accentSurface,nodeInk,route,secondaryRoute,font,light}
}

export function mediaDirection(theme){
 return [
  'Match the approved presentation palette throughout the image.',
  'Use the exact hue family of these swatches for paper and lighting '+theme.background+', anchor color '+theme.accent+', quiet secondary accents '+theme.muted+', deep details '+theme.ink+'.',
  'Set a '+theme.tone+' '+(theme.light?'light':'dark')+' tonal atmosphere with restrained saturation. Let materials and people look natural, and use the theme accent selectively to guide attention.',
 ].join(' ')
}

export function illustrationCanvas(page,template,figureIndex){
 const {canvas,layout}=page.nativeLayout??{}
 // When an illustration is appended after project figures, it follows the last figure.
 const originals=page.item.figures?.length??(page.item.figure?1:0)
 const index=figureIndex??originals
 const count=originals+(page.item.illustrations?.length??(page.item.illustration?1:0))
 const slots=layout?.slots?.filter(slot=>slot.role==='image')??[]
 const slot=slots.find(slot=>slot.index===index||slot.range&&slot.range.start<=index&&index<slot.range.end)??slots[0]
 const selectedCount=slot?.index!==undefined?1:slot?.range?slot.range.end-slot.range.start:count
 const columns=slot?.style?.columns??Math.min(selectedCount,2)
 const rows=Math.ceil(selectedCount/columns)
 const width=canvas&&slot?canvas.width*slot.rect.w/columns:template.width
 const captionHeight=slot&&!usesOverlayCaption(slot,page.nativeLayout?.platformReportLayout)?(slot.style?.fontSize??20)*1.25:0
 const height=canvas&&slot?canvas.height*slot.rect.h/rows-captionHeight:template.height
 const ratio=width/height
 if(!Number.isFinite(ratio)||!(ratio>0))return template
 const bounded=Math.max(.4,Math.min(2.5,ratio))
 const span=1024
 const shortSide=16*Math.round((bounded>=1?span/bounded:span*bounded)/16)
 return bounded>=1?{width:span,height:shortSide}:{width:shortSide,height:span}
}
