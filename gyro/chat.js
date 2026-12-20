const mongoose = require("mongoose");
const { limitRequests } = require("./auth");
const { withWalletTransaction: transaction } = require("../services/wallet");
const { notifyUser } = require("../services/gyroPushNotifications");
const Block = require("../models/GyroPlayerBlock");

const roomSchema = new mongoose.Schema({
    _id:String, guild:String, team:String, players:[String], requester:String,
    state:String, last:String, lastAt:Date, unread:{type:Map,of:Number}
});
roomSchema.index({guild:1,players:1,lastAt:-1});
const Room = mongoose.model("GyroChatRoom",roomSchema);
const messageSchema = new mongoose.Schema({room:String, sender:String, name:String, text:String, at:Date, clientId:String});
messageSchema.index({room:1,_id:-1});
const Message = mongoose.model("GyroChatMessage",messageSchema);
const Preferences = mongoose.model("GyroChatPreferences",new mongoose.Schema({
    _id:String, blocked:[String], muted:[String], requests:Boolean, alerts:Boolean, online:Boolean, seen:Date
}));
const Report = mongoose.model("GyroChatReport",new mongoose.Schema({
    guild:String, reporter:String, room:String, message:String, sender:String, createdAt:Date
}));
const valid = id => typeof id==="string" && /^[a-f0-9]{24}$/.test(id);
function check(ok,message="Chat unavailable.") {
    if(!ok) throw Object.assign(new Error(message),{invalid:true});
}
const teamKey = id => "team:"+id;
const pairKey = (a,b) => [a,b].sort().join(":");
const label = p => p.ign || "Player";
function allowed(me,other,id,target) {
    return !me?.blocked?.includes(target) && !other?.blocked?.includes(id);
}

function mount(router,guild,Profile,Team) {
    const path="/chat";
    const getPrefs = async id => await Preferences.findById(id).lean() || {};
    async function context(req,session=null) {
        const id=String(req.player._id);
        const target=req.body.target;
        const prefs=await Preferences.findById(id).session(session).lean();
        if(typeof target==="string" && target.startsWith("team:")){
            check(valid(target.slice(5)));
            const team=await Team.findOne({_id:target.slice(5),guild,members:id}).session(session).lean();
            check(team,"You are no longer in this squad.");
            return {id,key:target,team,others:team.members.filter(x=>x!==id),prefs};
        }
        check(valid(target)&&target!==id);
        const peer=await Profile.findOne({_id:target,guild}).session(session).lean();
        const other=await Preferences.findById(target).session(session).lean();
        check(peer?.ign && allowed(prefs,other,id,target));
        const key=pairKey(id,target);
        const room=await Room.findById(key).session(session).lean();
        check(room?.state!=="declined");
        if(!room){
            check(other?.requests!==false,"Player is not accepting requests.");
            check((peer.looking && peer.invites!==false) || await Team.exists({guild,members:{$all:[id,target]}}).session(session));
            check(!await Block.exists({guildId:guild,userId:peer.owner}).session(session));
        }
        return {id,key,room,others:[target],prefs};
    }

    router.get(path,limitRequests(100,60000),async(req,res)=>{
        const id=String(req.player._id);
        const [me,team,rooms]=await Promise.all([
            getPrefs(id),Team.findOne({guild,members:id}).lean(),
            Room.find({guild,players:id,state:{$ne:"declined"}}).sort({lastAt:-1}).lean()
        ]);
        if(me.online!==false && (!me.seen || Date.now()-me.seen.getTime()>45000)){
            await Preferences.updateOne({_id:id},{$set:{seen:new Date()}},{upsert:true});
        }
        const teamId=team && teamKey(team._id);
        if(req.query.summary==="1"){
            const group=teamId?await Room.findById(teamId).select("unread").lean():null;
            const filtered=rooms.filter(r=>!r.players.some(k=>me.blocked?.includes(k)));
            return res.set("Cache-Control","no-store").json({count:filtered.reduce((n,r)=>n+(r.unread?.[id]||0),group?.unread?.[id]||0)});
        }
        const extra=req.query.target;
        const ids=new Set([...(me.blocked||[]),...(team?.members||[])]);
        for(const room of rooms) for(const pid of room.players)ids.add(pid);
        if(valid(extra)&&extra!==id)ids.add(extra);
        const [profiles,prefs,group]=await Promise.all([
            Profile.find({guild,_id:{$in:[...ids]}}).select("ign role invites looking").lean(),
            Preferences.find({_id:{$in:[...ids]}}).lean(),
            teamId?Room.findById(teamId).lean():null
        ]);
        const people=new Map(profiles.map(p=>[String(p._id),p]));
        const settings=new Map(prefs.map(p=>[p._id,p]));
        const chats=[];
        function summary(key,room,name,role,state) {
            const p=settings.get(key);
            chats.push({id:key,name,role,state,online:p?.online!==false && !!p?.seen && Date.now()-p.seen.getTime()<90000,
                muted:!!me.muted?.includes(key),last:room?.last,lastAt:room?.lastAt,unread:room?.unread?.[id]||0});
        }
        if(team)summary(teamId,group,team.name,"Squad","team");
        for(const room of rooms){
            const peer=room.players.find(x=>x!==id);
            const p=people.get(peer);
            if(p && allowed(me,settings.get(peer),id,peer))
                summary(peer,room,label(p),p.role,room.state==="accepted"?"friend":room.requester===id?"sent":"request");
        }
        let messages=[],more=false;
        if(extra){
            let item=chats.find(c=>c.id===extra);
            if(!item && valid(extra)){
                const p=people.get(extra);
                check(extra!==id && p && (team?.members.includes(extra)|| (p.looking&&p.invites!==false)) && allowed(me,settings.get(extra),id,extra));
                check(!await Room.exists({_id:pairKey(id,extra)}));
                check(settings.get(extra)?.requests!==false,"Player is not accepting requests.");
                summary(extra,null,label(p),p.role,"new");
                item=chats.at(-1);
            }
            check(item);
            const query={room:extra===teamId?teamId:pairKey(id,extra)};
            if(valid(req.query.before))query._id={$lt:req.query.before};
            const rows=await Message.find(query).sort({_id:-1}).limit(51).lean();
            more=rows.length>50;
            messages=rows.slice(0,50).reverse().map(m=>({id:m._id,name:m.name,self:m.sender===id,clientId:m.sender===id?m.clientId:undefined,text:m.text,at:m.at}));
        }
        res.set("Cache-Control","no-store").json({chats,messages,more,profileReady:!!req.player.ign,
            prefs:{requests:me.requests!==false,alerts:me.alerts!==false,online:me.online!==false,invites:req.player.invites!==false},
            blocked:(me.blocked||[]).map(key=>({id:key,name:people.get(key)?.ign||"Player"})),
            team:team?{id:teamId,name:team.name,captain:team.captain===id,members:team.members.map(k=>({id:k,name:people.get(k)?.ign||"Player"})),sent:team.captain===id?team.invites:[]}:null});
    });

    router.post(path,limitRequests(60,60000),async(req,res)=>{
        const id=String(req.player._id);
        const {op,target,value,text,before}=req.body||{};
        if(op==="preference"){
            check(["online","alerts","requests"].includes(target)&&typeof value==="boolean");
            await Preferences.updateOne({_id:id},{$set:{[target]:value}},{upsert:true});
        } else if(op==="unblock"){
            check(valid(target));
            await Preferences.updateOne({_id:id},{$pull:{blocked:target}});
        } else if(op==="send"){
            check(req.player.ign,"Save your gaming name in Edit Profile first.");
            check(typeof text==="string"&&text.trim()&&text.length<=500,"Enter 1–500 characters.");
            const clientId=/^[a-f0-9]{32}$/.test(String(req.body.clientId))?String(req.body.clientId):undefined;
            const recipients=await transaction(async session=>{
                const {key,room,team,others}=await context(req,session);
                check(team||!room||room.state==="accepted","Wait for the player to accept your request.");
                const at=new Date();
                const counts=Object.fromEntries(others.map(k=>["unread."+k,1]));
                await Room.updateOne({_id:key},{
                    $setOnInsert:team?{guild,team:String(team._id),state:"team"}:{guild,players:[id,target],state:"pending",requester:id},
                    $set:{last:text.trim(),lastAt:at},$inc:counts
                },{upsert:true,session,setDefaultsOnInsert:false});
                await Message.create([{room:key,sender:id,name:req.player.ign,text:text.trim(),at,clientId}],{session});
                return others;
            });
            res.json({ok:true});
            void deliver(recipients,id,target).catch(()=>console.warn("Chat notification unavailable"));
            return;
        } else {
            const {key,room,team}=await context(req);
            if(op==="accept"||op==="reject"){
                check(room?.state==="pending"&&room.requester===target);
                const result=await Room.updateOne({_id:key,state:"pending",requester:target},{$set:{state:op==="accept"?"accepted":"declined"}});
                check(result.modifiedCount);
            } else if(op==="read"){
                check(valid(before));
                const latest=await Message.findOne({room:key}).sort({_id:-1}).lean();
                if(String(latest?._id)===before)await Room.updateOne({_id:key,lastAt:latest.at},{$set:{["unread."+id]:0}});
            } else if(op==="mute"||op==="block"){
                check(typeof value==="boolean" && (op==="mute"||!team));
                await Preferences.updateOne({_id:id},{[value?"$addToSet":"$pull"]:{[op==="mute"?"muted":"blocked"]:target}},{upsert:true});
            } else if(op==="report"){
                const msg=await Message.findOne({room:key,sender:{$ne:id}}).sort({_id:-1}).lean();
                check(msg,"No incoming message to report.");
                await Report.create({guild,reporter:id,room:key,message:String(msg._id),sender:msg.sender,createdAt:new Date()});
            } else check(false);
        }
        res.json({ok:true});
    });

    async function deliver(ids,sender,target){
        if(!ids.length)return;
        const denied=await Preferences.distinct("_id",{_id:{$in:ids},$or:[{alerts:false},{blocked:sender},{muted:target.startsWith("team:")?target:sender}]});
        const peers=await Profile.find({guild,_id:{$in:ids.filter(x=>!denied.includes(x))},notify:{$ne:false}}).lean();
        await Promise.all(peers.map(p=>notifyUser(p.owner,"chat_message",{guildId:guild,id:(target.startsWith("team:") ? target : sender) + ":" + new mongoose.Types.ObjectId().toString()})));
    }
}
module.exports={mount,Preferences};
