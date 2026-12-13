const router = require('express').Router();
const { Op } = require('sequelize');
const User = require('../models/User');
const Profile = require('../models/Profile');
const ClubStaff = require('../models/ClubStaff');
const ClubMember = require('../models/ClubMember');
const categoryOf = value => String(value || '').toUpperCase().replace(/^FIRST_TEAM$/, 'SENIOR');
const activeDates = () => ({leftAt:null,[Op.or]:[{joinedAt:null},{joinedAt:{[Op.lte]:new Date()}}]});
const validContract = value => { const v=String(value||'').trim(); if(!v||v.toLowerCase()==='vazhdon') return true; const d=new Date(/^\d{4}-\d{2}-\d{2}$/.test(v)?v+'T23:59:59.999Z':v); return Number.isFinite(d.getTime())&&d>=new Date(); };
const {loadAcademyRoster}=require('../utils/academyRoster');
const auth = require('../middleware/auth');
const { normalizeTrainingSchedule, publicTrainingSchedule } = require('../utils/trainingSchedule');
async function ownClub(req,res,next) {
  try {
    if (req.user.role !== 'club') return res.sendStatus(403);
    const club = await User.findOne({where:{id:req.user.id,role:'club',adminVerified:true,bannedAt:null,deletedAt:null},attributes:['id']});
    if (!club) return res.sendStatus(403);
    next();
  } catch(e) { next(e); }
}
router.get('/me/training-schedule',auth,ownClub,async(req,res,next)=>{
  try {
    const p=await Profile.findOne({where:{userId:req.user.id},attributes:['trainingSchedule']});
    if(!p) return res.sendStatus(404);
    res.set('Cache-Control','no-store').json({trainingSchedule:p.trainingSchedule});
  } catch(e){next(e);}
});
router.put('/me/training-schedule',auth,ownClub,async(req,res,next)=>{
  let rows;
  try { rows=normalizeTrainingSchedule(req.body?.trainingSchedule); }
  catch(e){return res.status(400).json({msg:'Invalid training schedule'});}
  // Coach assignment is not supported until membership validation is added.
  if(rows.some(r=>r.coachId!==null)) return res.status(400).json({msg:'Coach assignment not supported yet'});
  try {
    const [count]=await Profile.update({trainingSchedule:rows},{where:{userId:req.user.id}});
    if(!count) return res.sendStatus(404);
    res.set('Cache-Control','no-store').json({trainingSchedule:rows});
  } catch(e){next(e);}
});
router.get('/me/calendar',auth,async(req,res,next)=>{
  try {
    const role=req.user.role;
    let assignments=[];
    if(role==='athlete'){
      const rows=await ClubMember.findAll({where:{athleteId:req.user.id,status:'approved',...activeDates()},attributes:['clubId','competitionCategory','teamType','squadGroup']});
      assignments=rows.map(r=>({clubId:r.clubId,category:categoryOf(r.competitionCategory||r.teamType),subgroup:r.squadGroup||''}));
    } else if(role==='coach'){
      const rows=await ClubStaff.findAll({where:{staffId:req.user.id,status:'active',...activeDates()},attributes:['clubId','teamType','contractUntil']});
      assignments=rows.filter(r=>validContract(r.contractUntil)).map(r=>({clubId:r.clubId,category:categoryOf(r.teamType),allSubgroups:true}));
    } else if(role==='club') assignments=[{clubId:req.user.id,all:true}];
    const ids=[...new Set(assignments.map(a=>a.clubId))];
    const clubs=await User.findAll({where:{id:ids,role:'club',adminVerified:true,bannedAt:null,deletedAt:null},attributes:['id']});
    const profiles=await Profile.findAll({where:{userId:clubs.map(c=>c.id)},attributes:['userId','club','trainingSchedule']});
    const trainingSchedule=profiles.flatMap(p=>normalizeTrainingSchedule(p.trainingSchedule||[]).filter(r=>assignments.some(a=>a.clubId===p.userId&&(a.all||(a.category===r.category&&(a.allSubgroups||!r.subgroup||a.subgroup===r.subgroup))))).map(({coachId,isPublic,...r})=>({...r,clubId:p.userId,club:p.club})));
    res.set('Cache-Control','no-store').json({trainingSchedule});
  } catch(e){next(e);}
});
router.get('/:clubId', async (req,res,next) => {
  const id = Number(req.params.clubId);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({msg:'Invalid clubId'});
  try {
    const club = await User.findOne({where:{id,role:'club',adminVerified:true,bannedAt:null,deletedAt:null},attributes:['id']});
    if (!club) return res.status(404).json({msg:'Academy not found'});
    const profile = await Profile.findOne({where:{userId:id},attributes:['club','founded','trainingSchedule','clubLogo','profilePhoto','bio','coverPhoto','city']});
    const staff = await ClubStaff.findAll({where:{clubId:id,status:'active',leftAt:null,[Op.or]:[{joinedAt:null},{joinedAt:{[Op.lte]:new Date()}}]},attributes:['staffRole','teamType','contractUntil'],include:[{model:User,as:'staff',required:true,where:{role:'coach',bannedAt:null,deletedAt:null},attributes:['id','firstName','lastName']}]});
    const coachProfiles = await Profile.findAll({where:{userId:staff.map(s=>s.staff.id)},attributes:['userId','profilePhoto','privacy']});
    const coachPhotos = new Map(coachProfiles.map(p=>[p.userId,p.privacy?.gallery==='private'||p.privacy?.gallery==='followers'?null:p.profilePhoto]));
    const coaches = staff.filter(s=>{
      const expiry=String(s.contractUntil||'').trim();
      if (!expiry || expiry.toLowerCase()==='vazhdon') return true;
      const date=new Date(/^\d{4}-\d{2}-\d{2}$/.test(expiry)?expiry+'T23:59:59.999Z':expiry);
      return Number.isFinite(date.getTime()) && date>=new Date();
    }).map(s=>({id:s.staff.id,photo:coachPhotos.get(s.staff.id)||null,name:[s.staff.firstName,s.staff.lastName].filter(Boolean).join(' '),role:s.staffRole,category:s.teamType})).filter(s=>s.name);
    const members=await ClubMember.findAll({where:{clubId:id,status:'approved',...activeDates()},attributes:['competitionCategory','teamType','squadGroup']});
    const groups=[...new Map(members.filter(m=>/^u\d+$/i.test(m.competitionCategory||m.teamType)||/^senior$/i.test(m.competitionCategory||'')).map(m=>{const category=categoryOf(m.competitionCategory||m.teamType),subgroup=m.squadGroup||'';return [category+':'+subgroup,{category,subgroup}]})).values()];
    res.set('Cache-Control','no-store');
    return res.json({groups,clubId:id,name:profile?.club||null,founded:profile?.founded||null,clubLogo:profile?.clubLogo||profile?.profilePhoto||null,bio:profile?.bio||null,coverPhoto:profile?.coverPhoto||null,city:profile?.city||null,coaches,athletes:await loadAcademyRoster(id),trainingSchedule:publicTrainingSchedule(profile?.trainingSchedule || [])});
  } catch(error){return next(error);}
});
module.exports=router;
