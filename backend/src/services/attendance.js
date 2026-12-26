import {AppError} from "../utils/AppError.js";
import {recordAuditLog} from "../repositories/audit.repository.js";

const roster = `SELECT t.team_name,t.reference_code,tr.name AS track,p.full_name,p.is_leader,
 pp.id AS pass_id,a.arrived_at
 FROM hackwarts.participant_passes pp JOIN hackwarts.teams t ON t.id=pp.team_id
 JOIN hackwarts.participants p ON p.id=pp.participant_id AND p.team_id=t.id
 JOIN hackwarts.tracks tr ON tr.id=t.track_id
 LEFT JOIN hackwarts.arrivals a ON a.pass_id=pp.id
 WHERE pp.status='active' AND p.is_active AND t.status IN ('approved','checked_in')`;

export async function attendance(pool,raw,actor,requestId){
  if(raw===null && !actor) return (await pool.query(roster+" ORDER BY t.team_name,p.member_position")).rows;
  const code=typeof raw==="string"?raw.trim().toUpperCase():"";
  if(!/^HWP27-[A-Z0-9]{6,20}$/.test(code)) throw new AppError("Enter a Hackwarts pass identifier.",400,"INVALID_PASS");
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    const person=(await db.query(roster+" AND pp.pass_code=$1"+(actor?" FOR UPDATE OF t":""),[code])).rows[0];
    if(!person) throw new AppError("No eligible active pass found.",404,"INACTIVE_PASS");
    if(actor){
      const result=await db.query("INSERT INTO hackwarts.arrivals(pass_id,admin_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING arrived_at",[person.pass_id,actor]);
      if(!result.rowCount) throw new AppError("Already checked in. Scan again to see arrival time.",409,"DUPLICATE_ENTRY");
      person.arrived_at=result.rows[0].arrived_at;
      await recordAuditLog(db,{actorAdminId:actor,action:"participant.check_in",targetType:"pass",targetId:person.pass_id,requestId});
    }
    const team=await db.query(roster+" AND t.reference_code=$1",[person.reference_code]);
    await db.query("COMMIT");
    return {...person,total:team.rows.length,arrived:team.rows.filter(r=>r.arrived_at).length};
  }catch(e){await db.query("ROLLBACK");throw e;}finally{db.release();}
}
