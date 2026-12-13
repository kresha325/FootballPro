import {useEffect,useState} from 'react';
import API from '../services/api';
import {useLocale} from '../contexts/LocaleContext';
export default function AcademyScheduleEditor(){
 const {t}=useLocale();
 const [rows,setRows]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 useEffect(()=>{let active=true;API.get('/academies/me/training-schedule').then(r=>{if(active)setRows(r.data.trainingSchedule)}).catch(()=>{if(active)setMessage('Gabim gjatë ngarkimit.')});return()=>{active=false}},[]);
 const change=(i,key,value)=>setRows(old=>old.map((r,j)=>j===i?{...r,[key]:value}:r));
 const save=async()=>{setBusy(true);setMessage('');try{const r=await API.put('/academies/me/training-schedule',{trainingSchedule:rows});setRows(r.data.trainingSchedule);setMessage('Ruajtur.')}catch{setMessage('Gabim gjatë ruajtjes.')}finally{setBusy(false)}};
 return <section className="space-y-3 border rounded p-3"><h3 className="font-bold">{t('Oraret e stërvitjeve')}</h3>
 {rows?.map((r,i)=><fieldset key={i} disabled={busy} className="space-y-2 border rounded p-2">
 <select aria-label={t('Kategoria')} value={r.category} onChange={e=>change(i,'category',e.target.value)}>{['U7','U9','U11','U13','U15','U17','U19','U21','U23','SENIOR'].map(c=><option key={c}>{c}</option>)}</select>
 <input aria-label={t('Grupi')} value={r.subgroup} maxLength={1} onChange={e=>change(i,'subgroup',e.target.value.toUpperCase())}/>
 <div className="flex flex-wrap gap-2">{['Hënë','Martë','Mërkurë','Enjte','Premte','Shtunë','Diel'].map((d,j)=><label key={d}><input type="checkbox" checked={r.days.includes(j+1)} onChange={e=>change(i,'days',e.target.checked?[...r.days,j+1]:r.days.filter(x=>x!==j+1))}/>{t(d)}</label>)}</div>
 <input aria-label={t('Fillimi')} type="time" value={r.start} onChange={e=>change(i,'start',e.target.value)}/><input aria-label={t('Përfundimi')} type="time" value={r.end} onChange={e=>change(i,'end',e.target.value)}/>
 <label><input type="checkbox" checked={r.isPublic} onChange={e=>change(i,'isPublic',e.target.checked)}/>{t('Publik')}</label>
 <button type="button" onClick={()=>setRows(old=>old.filter((_,j)=>j!==i))}>{t('Fshi')}</button></fieldset>)}
 {rows&&<div className="flex gap-3"><button type="button" disabled={busy||rows.length>=100} onClick={()=>setRows(old=>[...old,{category:'U11',subgroup:'',days:[1],start:'16:00',end:'17:00',isPublic:false}])}>{t('Shto')}</button><button type="button" disabled={busy} onClick={save}>{t('Ruaj')}</button></div>}
 <p role="status">{t(message)}</p></section>;
}
