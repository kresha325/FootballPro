const router = require('express').Router();
const { Op } = require('sequelize');
const User = require('../models/User');
const Profile = require('../models/Profile');
const ClubStaff = require('../models/ClubStaff');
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
router.get('/:clubId', async (req,res,next) => {
  const id = Number(req.params.clubId);
  if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({msg:'Invalid clubId'});
  try {
    const club = await User.findOne({where:{id,role:'club',adminVerified:true,bannedAt:null,deletedAt:null},attributes:['id']});
    if (!club) return res.status(404).json({msg:'Academy not found'});
    const profile = await Profile.findOne({where:{userId:id},attributes:['club','founded','trainingSchedule']});
    const staff = await ClubStaff.findAll({where:{clubId:id,status:'active',leftAt:null,[Op.or]:[{joinedAt:null},{joinedAt:{[Op.lte]:new Date()}}]},attributes:['staffRole','teamType','contractUntil'],include:[{model:User,as:'staff',required:true,where:{role:'coach',bannedAt:null,deletedAt:null},attributes:['firstName','lastName']}]});
    const coaches = staff.filter(s=>{
      const expiry=String(s.contractUntil||'').trim();
      if (!expiry || expiry.toLowerCase()==='vazhdon') return true;
      const date=new Date(/^\d{4}-\d{2}-\d{2}$/.test(expiry)?expiry+'T23:59:59.999Z':expiry);
      return Number.isFinite(date.getTime()) && date>=new Date();
    }).map(s=>({name:[s.staff.firstName,s.staff.lastName].filter(Boolean).join(' '),role:s.staffRole,category:s.teamType})).filter(s=>s.name);
    res.set('Cache-Control','no-store');
    return res.json({clubId:id,name:profile?.club||null,founded:profile?.founded||null,coaches,athletes:[],trainingSchedule:publicTrainingSchedule(profile?.trainingSchedule || [])});
  } catch(error){return next(error);}
});
module.exports=router;
