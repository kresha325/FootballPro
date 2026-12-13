import React,{useEffect,useState} from 'react';
import {View,Text,TextInput,TouchableOpacity} from '../../theme/nativeComponents';
import api from '../../api/client';
import {useLocale} from '../../context/LocaleContext';
export default function AcademyScheduleEditor(){
 const {t}=useLocale();
 const [rows,setRows]=useState(null),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
 useEffect(()=>{let active=true;api.get('/api/academies/me/training-schedule').then(r=>{if(active)setRows(r.data.trainingSchedule)}).catch(()=>{if(active)setMsg('Gabim gjatë ngarkimit.')});return()=>{active=false}},[]);
 const change=(i,k,v)=>setRows(old=>old.map((r,j)=>j===i?{...r,[k]:v}:r));
 const save=async()=>{setBusy(true);try{const r=await api.put('/api/academies/me/training-schedule',{trainingSchedule:rows});setRows(r.data.trainingSchedule);setMsg('Ruajtur.')}catch{setMsg('Gabim gjatë ruajtjes.')}finally{setBusy(false)}};
 const button=(label,fn,selected=false)=><TouchableOpacity disabled={busy} onPress={fn} style={{padding:10,borderWidth:1,borderRadius:8,opacity:selected?1:0.65}}><Text>{label}</Text></TouchableOpacity>;
 return <View style={{gap:12,padding:12,borderWidth:1,borderRadius:12}}><Text style={{fontWeight:'bold'}}>{t('Oraret e stërvitjeve')}</Text>
 {rows?.map((r,i)=><View key={i} style={{gap:8,padding:8,borderWidth:1,borderRadius:8}}>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{['U7','U9','U11','U13','U15','U17','U19','U21','U23','SENIOR'].map(c=><View key={c}>{button(c,()=>change(i,'category',c),r.category===c)}</View>)}</View>
 <TextInput editable={!busy} placeholder={t('Grupi')} value={r.subgroup} maxLength={1} onChangeText={v=>change(i,'subgroup',v.toUpperCase())}/>
 <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{['Hënë','Martë','Mërkurë','Enjte','Premte','Shtunë','Diel'].map((d,j)=><View key={d}>{button(t(d),()=>change(i,'days',r.days.includes(j+1)?r.days.filter(x=>x!==j+1):[...r.days,j+1]),r.days.includes(j+1))}</View>)}</View>
 <Text>{t('Fillimi')} / {t('Përfundimi')} (HH:mm)</Text>
 <TextInput editable={!busy} value={r.start} maxLength={5} onChangeText={v=>change(i,'start',v)}/><TextInput editable={!busy} value={r.end} maxLength={5} onChangeText={v=>change(i,'end',v)}/>
 {button(t(r.isPublic?'Publik':'Privat'),()=>change(i,'isPublic',!r.isPublic),r.isPublic)}
 {button(t('Fshi'),()=>setRows(old=>old.filter((_,j)=>j!==i)))}</View>)}
 {rows&&<>{rows.length<100&&button(t('Shto'),()=>setRows(old=>[...old,{category:'U11',subgroup:'',days:[1],start:'16:00',end:'17:00',isPublic:false}]))}{button(t('Ruaj'),save,true)}</>}
 {!!msg&&<Text>{t(msg)}</Text>}</View>;
}
