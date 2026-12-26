import {randomBytes} from "node:crypto";
import {readFile} from "node:fs/promises";
import {parse} from "csv-parse/sync";
import {AppError} from "../utils/AppError.js";

const norm = value => String(value || "").trim().normalize("NFC").toLowerCase();
export function eligible(csv, team, email) {
  const rows = parse(csv,{bom:true,columns: headers=>headers.map(norm),skip_empty_lines:true,trim:true});
  if (!rows.length || rows.some(r=>!r.team_name || !r.leader_email)) throw Error("Invalid finalist roster");
  return rows.some(r=>norm(r.team_name)===norm(team) && norm(r.leader_email)===norm(email));
}

export async function finalize(client, team, leader, track, config) {
  if (config.roster) {
    let ok;
    try { ok=eligible(await readFile(config.roster,"utf8"),team.team_name,leader.email); }
    catch { throw new AppError("The finalist list is unavailable. Contact the organizers.",503,"ROSTER_UNAVAILABLE"); }
    if (!ok) throw new AppError("Check your shortlisted team name and leader email.",403,"FINALIST_REQUIRED");
  }
  // Follow the existing transition trigger inside the original transaction.
  // Intermediate states never become visible to other connections.
  for (const [from,to] of [["submitted","shortlisted"],["shortlisted","approved"]]) {
    const result=await client.query("UPDATE hackwarts.teams SET status=$2,updated_at=now() WHERE id=$1 AND status=$3",[team.id,to,from]);
    if(result.rowCount!==1) throw Error("Unexpected registration state");
    await client.query(`INSERT INTO hackwarts.registration_status_history(team_id,from_status,to_status,reason)
      VALUES($1,$2,$3,'Offline finalist registration • automatic transition')`,[team.id,from,to]);
  }
  team.status="approved";
  const people=await client.query("SELECT id FROM hackwarts.participants WHERE team_id=$1 AND is_active ORDER BY member_position",[team.id]);
  if(people.rows.length!==team.team_size) throw Error("Incomplete roster");
  for (const person of people.rows) {
    await client.query(`INSERT INTO hackwarts.participant_passes(pass_code,team_id,participant_id,status)
      VALUES($1,$2,$3,'active')`,["HWP27-"+randomBytes(6).toString("hex").toUpperCase(),team.id,person.id]);
  }
  const mode=config.emailMode;
  const payload={teamName:team.team_name,referenceCode:team.reference_code,teamSize:team.team_size,
    trackName:track.name,emailMode:mode,reporting:config.reporting || ""};
  await client.query(`INSERT INTO hackwarts.email_jobs(idempotency_key,team_id,participant_id,job_type,
    recipient_email,recipient_name,payload,status,provider,delivery_mode,next_attempt_at)
    VALUES($1,$2,$3,'finalist_pack',$4,$5,$6,'pending',$7,$7, greatest(now(),$8::timestamptz))`,
    ["finalist:"+team.id,team.id,leader.id,leader.email,leader.full_name,JSON.stringify(payload),mode,config.releaseAt || null]);
}
