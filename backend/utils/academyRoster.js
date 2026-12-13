const {Op}=require('sequelize');
const ClubMember=require('../models/ClubMember');
const User=require('../models/User');
const Profile=require('../models/Profile');
const GuardianConsent=require('../models/GuardianConsent');
const {normalizePrivacy}=require('./profilePrivacy');
async function loadAcademyRoster(clubId){
 const now=new Date();
 const rows=await ClubMember.findAll({where:{clubId,status:'approved',leftAt:null,[Op.or]:[{joinedAt:null},{joinedAt:{[Op.lte]:now}}]},attributes:['athleteId','competitionCategory','teamType','squadGroup'],include:[{model:User,as:'athlete',required:true,where:{role:'athlete',parentVerified:true,clubVerified:true,bannedAt:null,deletedAt:null},attributes:['firstName','lastName']}]});
 const ids=[...new Set(rows.map(r=>r.athleteId))];
 if(!ids.length)return [];
 const consents=await GuardianConsent.findAll({where:{minorUserId:ids,consentPurpose:'minor_account_authorization',verifiedAt:{[Op.lte]:now},revokedAt:null,[Op.or]:[{consentExpiresAt:null},{consentExpiresAt:{[Op.gt]:now}}]},attributes:['minorUserId','consentScope']});
 const authorized=new Set(consents.filter(c=>Array.isArray(c.consentScope)&&c.consentScope.some(s=>s?.purpose==='club_website_publication'&&s.clubId===clubId&&s.publishName===true&&s.publishCategory===true)).map(c=>c.minorUserId));
 const profiles=await Profile.findAll({where:{userId:ids},attributes:['userId','privacy']});
 const publicCareer=new Set(profiles.filter(p=>normalizePrivacy(p.privacy).career==='public').map(p=>p.userId));
 return rows.filter(r=>authorized.has(r.athleteId)&&publicCareer.has(r.athleteId)).map(r=>({name:[r.athlete.firstName,r.athlete.lastName].filter(Boolean).join(' '),category:String(r.competitionCategory||r.teamType||'').toUpperCase().replace(/^FIRST_TEAM$/,'SENIOR'),subgroup:r.squadGroup||null})).filter(r=>r.name);
}
module.exports={loadAcademyRoster};
