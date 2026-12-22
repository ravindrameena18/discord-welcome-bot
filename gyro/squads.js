const mongoose = require("mongoose");
const { Account, Session } = require("../models/GyroAccount");
const { requireAccount, limitRequests } = require("./auth");
const { withWalletTransaction } = require("../services/wallet");
const Block = require("../models/GyroPlayerBlock");
const roles = ["Rusher","Sniper","Assaulter","Nader","IGL","Support","Flanker","All-rounder"];
const choices = { role:roles, second:["None",...roles], rank:["Diamond","Heroic","Master","Grandmaster"],
    lang:["Hindi","English","Marathi","Tamil"], exp:["Under 1 year","1–2 years","3–4 years","5+ years"] };
const schema = new mongoose.Schema({
    guild:String, owner:String, discordName:String, ign:String, uid:String, role:String, second:String, rank:String, lang:String, exp:String,
    mic:Boolean, looking:Boolean, invites:Boolean, publicUid:Boolean, publicRank:Boolean, language:String,
    sound:Boolean, notify:Boolean, photo:{type:Buffer,select:false}, photoVersion:String, deletionRequested:Date
},{timestamps:true});
schema.index({guild:1,owner:1},{unique:true});
schema.index({guild:1,looking:1,updatedAt:-1});
const Profile = mongoose.model("GyroGamingProfile",schema);
const teamSchema = new mongoose.Schema({guild:String,name:String,captain:String,members:[String],invites:[String],requests:[String]}, {timestamps:true});
teamSchema.index({guild:1,members:1},{unique:true});
teamSchema.index({guild:1,name:1},{unique:true});
const Team = mongoose.model("GyroSquad",teamSchema);
const check=(ok,message="Invalid selection.")=>{if(!ok)throw Object.assign(new Error(message),{invalid:true})};
const key=v=>typeof v==="string"&&/^[a-f0-9]{24}$/.test(v);
function card(p,inside=false){
    return {id:String(p._id),ign:p.ign,role:p.role,lang:p.lang,mic:p.mic,
        uid:inside||p.publicUid!==false?p.uid:undefined,rank:inside||p.publicRank!==false?p.rank:undefined};
}
async function directory(guild,me,q,offset){
    const {Preferences}=require("./chat");
    const id=String(me._id);
    const [denied, blocked] = await Promise.all([
        Preferences.find({$or:[{_id:id},{blocked:id}]}).select("blocked").lean(),
        Block.distinct("userId",{guildId:guild})
    ]);
    const excluded=denied.flatMap(p=>p._id===id?p.blocked||[]:[p._id]).map(String);
    const match={owner:{$nin:[me.owner,...blocked]},"profileId":{$nin:excluded}};
    for(const k of ["role","lang"])if(choices[k].includes(q[k]))match[k]=q[k];
    const term=typeof q.search==="string"?q.search.trim().replace(/^@/,"").slice(0,80):"";
    if(term){
        const literal=new RegExp(term.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,"\\$&"),"i");
        match.$or=[{display:literal},{handle:literal},{ign:literal}];
    }
    // Discord sign-ins have no mobile account. Keep just the public name for each ID.
    const rows=await Account.aggregate([
        {$project:{_id:0,owner:"$_id",display:"$displayName",handle:"$handle"}},
        {$unionWith:{coll:Session.collection.name,pipeline:[
            {$match:{discordName:{$type:"string"},expiresAt:{$gt:new Date()}}},
            {$sort:{createdAt:-1}},{$group:{_id:"$userId",display:{$first:"$discordName"}}},
            {$project:{_id:0,owner:"$_id",display:1}}
        ]}},
        {$unionWith:{coll:Profile.collection.name,pipeline:[
            {$match:{guild,owner:/^[0-9]+$/}},
            {$project:{_id:0,owner:1,display:{$ifNull:["$discordName","$ign"]}}}
        ]}},
        {$group:{_id:"$owner",display:{$first:"$display"},handle:{$first:"$handle"}}},
        {$lookup:{from:Profile.collection.name,localField:"_id",foreignField:"owner",
            pipeline:[{$match:{guild}},{$project:{ign:1,uid:1,role:1,rank:1,lang:1,mic:1,publicUid:1,publicRank:1}}],as:"gaming"}},
        {$unwind:{path:"$gaming",preserveNullAndEmptyArrays:true}},
        {$project:{owner:"$_id",display:{$ifNull:["$display","$handle","$gaming.ign","Gyro player"]},
            handle:1,profileId:{$toString:"$gaming._id"},ign:"$gaming.ign",role:"$gaming.role",lang:"$gaming.lang",gaming:1}},
        {$match:match},
        // Rank before pagination and before masking private UID/rank fields.
        {$set:{complete:{$and:["ign","uid","role","rank"].map(field=>(
            {$ne:[{$ifNull:["$gaming."+field,""]},""]}
        ))}}},
        {$sort:{complete:-1,display:1,_id:1}},{$skip:offset},{$limit:25}
    ]);
    return rows.map(({display,handle,gaming,complete})=>({display,handle,...(complete?card(gaming):{})}));
}
async function finder(guild,me,q){
    const id=String(me._id);
    const all = !q.view;
    const mineQuery = Team.findOne({guild,members:id}).lean().exec();
    const peopleQuery = mineQuery.then(mine => {
        if (!mine || q.view === "teams") return [];
        const ids = [...mine.members];
        if (mine.captain === id) ids.push(...mine.requests,...mine.invites);
        return Profile.find({guild,_id:{$in:ids}}).lean();
    });
    const offset=Math.max(0,Math.min(100000,parseInt(q.page,10)||0))*24;
    const [mine,people,players,teams,incoming]=await Promise.all([
        mineQuery, peopleQuery,
        all || q.view==="players" ? directory(guild,me,q,offset) : [],
        !all && q.view!=="teams" ? [] : Team.find({guild,"members.4":{$exists:false},members:{$ne:id}}).sort({_id:-1}).skip(offset).limit(25).lean(),
        !all && q.view!=="requests" ? [] : Team.find({guild,invites:id,"members.4":{$exists:false}}).limit(100).lean()
    ]);
    const captain=mine?.captain===id;

    const refs=new Map(people.map(p=>[String(p._id),p]));
    const project=(ids,inside=false)=>ids.map(k=>refs.get(k)).filter(Boolean).map(p=>card(p,inside));
    const brief=t=>({id:String(t._id),name:t.name,size:t.members.length,requested:t.requests.includes(id)});
    return {players:players.slice(0,24),morePlayers:players.length>24,teams:teams.slice(0,24).map(brief),moreTeams:teams.length>24,
        incoming:incoming.map(brief),mine:mine?{...brief(mine),captain,members:project(mine.members,true),
            requests:captain?project(mine.requests):[],sent:captain?project(mine.invites):[]}:null};
}
async function action(guild,id,body){
    const {op,target,team}=body;
    await withWalletTransaction(async session=>{
        const me=await Profile.findOne({_id:id,guild}).session(session);
        check(me?.ign,"Save your gaming name and UID in Edit Profile first.");
        const own=await Team.findOne({guild,members:id}).session(session);
        const cap=own?.captain===id;
        if(op==="create"){
            const name=typeof body.name==="string"?body.name.trim():"";
            check(!own&&name.length&&name.length<=24,"Choose a team name up to 24 characters.");
            await Team.create([{guild,name,captain:id,members:[id]}],{session});
            await Profile.updateOne({_id:id},{looking:true,invites:true},{session});
            await Team.updateMany({guild,$or:[{requests:id},{invites:id}]},{$pull:{requests:id,invites:id}},{session});
            return;
        }
        check(key(team),"Choose a team.");
        const t=await Team.findOne({_id:team,guild}).session(session);
        check(t,"Team no longer exists.");
        const manage=cap&&String(own._id)===team;
        const remove=(arr,v)=>arr.filter(x=>x!==v);
        if(op==="disband"||op==="leave"){
            check(own&&String(own._id)===team);
            if(op==="disband"){check(manage);await t.deleteOne({session});return}
            check(!cap);t.members=remove(t.members,id);
        }else if(op==="cancelRequest"||op==="decline"){
            if(op==="decline")t.invites=remove(t.invites,id);
            else t.requests=remove(t.requests,id);
        }else if(["cancelInvite","reject","remove"].includes(op)){
            check(manage&&key(target)&&target!==id);
            const field={cancelInvite:"invites",reject:"requests",remove:"members"}[op];
            t[field]=remove(t[field],target);
        }else{
            check(t.members.length<5,"Team is full.");
            if(op==="request"){
                check(!own&&!t.requests.includes(id)&&t.requests.length<100);
                t.requests.push(id);
            }else if(op==="invite"){
                check(manage&&key(target)&&!t.members.includes(target)&&!t.invites.includes(target)&&t.invites.length<100);
                const player=await Profile.findOne({_id:target,guild}).session(session);
                check(player?.ign,"Player is unavailable.");
                const {Preferences}=require("./chat");
                check(!await Preferences.exists({$or:[{_id:target,blocked:id},{_id:id,blocked:target}]}).session(session),"Player is unavailable.");
                t.invites.push(target);
            }else{
                const joining=op==="accept"?id:target;
                check(op==="accept"?(!own&&t.invites.includes(id)):(op==="approve"&&manage&&key(target)&&t.requests.includes(target)));
                check(!await Team.exists({guild,members:joining}).session(session),"Player is already in a team.");
                const player=await Profile.findOne({_id:joining,guild}).session(session);
                check(player?.uid&&!await Profile.exists({guild,_id:{$in:t.members},uid:player.uid}).session(session),"Duplicate or missing UID.");
                t.members.push(joining);
                t.requests=remove(t.requests,joining);t.invites=remove(t.invites,joining);
                await Profile.updateOne({_id:joining},{looking:true,invites:true},{session});
                await Team.updateMany({guild,_id:{$ne:t._id},$or:[{requests:joining},{invites:joining}]},{$pull:{requests:joining,invites:joining}},{session});
                if(t.members.length===5){t.invites=[];t.requests=[]}
            }
        }
        await t.save({session});
    });
}
function mount(api,guild){
 const router=require("express").Router();
 api.use("/squad",requireAccount,router);
 router.use(async(req,res,next)=>{
    await Promise.all([Profile.init(),Team.init()]);
    req.player=await Profile.findOne({guild,owner:req.gyroUser._id}).lean() || await Profile.findOneAndUpdate({guild,owner:req.gyroUser._id},{$setOnInsert:{guild,owner:req.gyroUser._id}},{upsert:true,returnDocument:"after"}).lean();
    if(req.gyroUser.provider==="discord" && req.player.discordName!==req.gyroUser.displayName){
        await Profile.updateOne({_id:req.player._id},{discordName:req.gyroUser.displayName},{timestamps:false});
    }
    next();
 });
 require("./chat").mount(router,guild,Profile,Team);
 router.get("/profile",async(req,res)=>{
    const {owner,guild:g,__v,createdAt,updatedAt,...profile}=req.player;
    const [account,t]=await Promise.all([
        Account.findById(owner).select("email emailVerifiedAt phone").lean(),
        Team.findOne({guild,members:String(profile._id)}).lean()
    ]);
    const mates=t?.captain===String(profile._id)?await Profile.find({guild,_id:{$in:t.members.slice(1)}}).select("ign uid").lean():[];
    res.json({profile:{publicUid:true,publicRank:true,...profile,looking:true,invites:true},verified:!!account?.emailVerifiedAt,phone:account?.phone?.slice(-4),email:account?.email,
        mates:t?.members.slice(1).map(id=>mates.find(m=>String(m._id)===id)).filter(Boolean).map(m=>card(m,true))||[]});
 });
 router.get("/photo",async(req,res)=>{
    const p=await Profile.findById(req.player._id).select("+photo").lean();
    if(!p?.photo)return res.sendStatus(404);
    res.type("jpeg").send(Buffer.isBuffer(p.photo)?p.photo:Buffer.from(p.photo.buffer));
 });
 router.get("/",async(req,res)=>res.json(await finder(guild,req.player,req.query)));
 router.post("/",limitRequests(45,60000),async(req,res)=>{
    await action(guild,String(req.player._id),req.body||{});
    res.json({ok:true});
 });
 router.patch("/profile",limitRequests(30,60000),async(req,res)=>{
    const data=req.body||{},set={};
    for(const k of ["looking","invites","publicUid","publicRank","notify","sound","mic"]){
        if(k in data){check(typeof data[k]==="boolean");set[k]=k==="looking"||k==="invites"||data[k]}
    }
    for(const [k,items] of Object.entries(choices)){
        if(k in data){check(items.includes(data[k]));set[k]=data[k]}
    }
    if("ign" in data){
        check(typeof data.ign==="string"&&data.ign.trim()&&data.ign.length<=24&&typeof data.uid==="string"&&/^[1-9]\d{4,14}$/.test(data.uid),"Enter a gaming name and valid UID.");
        check(set.role&&set.role!==set.second&&set.rank);
        set.ign=data.ign.trim();set.uid=data.uid;
    }
    if(set.uid&&set.uid!==req.player.uid){
        const mine=await Team.findOne({guild,members:String(req.player._id)}).lean();
        if(mine)check(!await Profile.exists({guild,_id:{$in:mine.members},uid:set.uid}),"Another teammate already uses that UID.");
    }
    if(data.removal===true){
        const userId=req.gyroUser._id;
        const [wallet,pending,entry]=await Promise.all([
            require("../models/Wallet").findOne({guildId:guild,userId}).lean(),
            require("../models/WalletTransaction").exists({guildId:guild,userId,status:"pending"}),
            require("../models/Tournament").exists({guildId:guild,$or:[
                {participants:{$elemMatch:{userId,status:"pending"}}},
                {status:{$in:["open","ongoing"]},participants:{$elemMatch:{userId,status:"approved"}}}
            ]})
        ]);
        check(!wallet||!(wallet.balance||wallet.lockedBalance||wallet.bonusBalance),"Clear your wallet, including locked funds and bonuses. Contact support for help.");
        check(!pending&&!entry,"Resolve pending payments and tournament entries before requesting deletion.");
        set.deletionRequested=new Date();
    }
    if(data.removal===false)set.deletionRequested=null;
    check(Object.keys(set).length);
    await Profile.updateOne({_id:req.player._id},{$set:set});
    res.json({ok:true});
 });
 router.post("/photo",limitRequests(8,60000),require("express").raw({type:"image/jpeg",limit:"100kb"}),async(req,res)=>{
    const buf=req.body;
    check(Buffer.isBuffer(buf)&&buf.length>4&&buf.readUInt16BE()===65496&&buf.readUInt16BE(buf.length-2)===65497,"Upload a JPEG photo.");
    await Profile.updateOne({_id:req.player._id},{photo:buf,photoVersion:String(Date.now())});
    res.json({ok:true});
 });
 router.delete("/photo",async(req,res)=>{
    await Profile.updateOne({_id:req.player._id},{$unset:{photo:1,photoVersion:1}});
    res.json({ok:true});
 });
 router.use((err,req,res,next)=>{
    if(err.invalid||err.code===11000)return res.status(400).json({error:err.invalid?err.message:"Team name taken or player already in a team."});
    next(err);
 });
}
module.exports={mount,Profile,Team};
