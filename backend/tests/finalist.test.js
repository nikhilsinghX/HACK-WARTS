import {it,expect} from "vitest";
import {eligible} from "../src/services/finalists.js";
import {attendance} from "../src/services/attendance.js";
import {renderEmailTemplate,createEmailSender} from "../src/services/email.service.js";
import {parseEnv} from "../src/config/env.js";
import {evaluateEmailRetryEligibility} from "../src/services/admin.service.js";

it("queues Gmail jobs without SMTP credentials and blocks local delivery", async () => {
  const env = { EMAIL_MODE: "gmail", GMAIL_QUEUE_ONLY: "true" };
  const config = parseEnv(env);
  expect(config).toMatchObject({ emailMode: "gmail", emailWorkerEnabled: false, gmailQueueOnly: true });
  await expect(createEmailSender(config).deliverJob(null, {})).rejects.toThrow("queue-only");
  for (const incompatible of [{EMAIL_WORKER_ENABLED:"true"}, {EMAIL_MODE:"mock"}, {GMAIL_APP_PASSWORD:"dummy"}]) {
    expect(() => parseEnv({...env, ...incompatible})).toThrow("GMAIL_QUEUE_ONLY");
  }
});

it("matches both roster columns on the same row, tolerating BOM, spaces and case",()=>{
 const csv='\uFEFFteam_name,leader_email\n"Stars, East",Lead@example.org\nWest,other@example.org';
 expect(eligible(csv," Stars, East ","lead@example.org")).toBe(true);
 expect(eligible(csv,"West","lead@example.org")).toBe(false);
 expect(()=>eligible("email\nlead@example.org","West","lead@example.org")).toThrow();
});
it("defaults to offline registration and no external mail",()=>{
 expect(parseEnv({NODE_ENV:"development"})).toMatchObject({finalist:true,emailMode:"mock",emailWorkerEnabled:false});
 expect(()=>parseEnv({EMAIL_MODE:"gmail"})).toThrow();
 expect(()=>parseEnv({PASS_RELEASE_AT:"2027-02-01"})).toThrow();
});
it("renders leader instructions as text and escapes the HTML version",()=>{
 const message=renderEmailTemplate({job_type:"finalist_pack",recipient_name:"Team Lead",payload:{teamSize:4,teamName:"<script>",referenceCode:"HW27-DEMO"}});
 expect(message.text).toContain("4 individual passes");
 expect(message.html).not.toContain("<script>");
});
it("blocks live jobs on the mock worker",async()=>{
 await expect(createEmailSender({emailMode:"mock"}).deliverJob(null,{job_type:"finalist_pack",delivery_mode:"gmail"})).rejects.toMatchObject({deferModeMismatch:true});
});
it("rejects irrelevant QR content before querying",async()=>{
 await expect(attendance(null,"https://example.org")).rejects.toMatchObject({code:"INVALID_PASS"});
});
it("blocks retries after reservation or cancellation",()=>{
 const job={status:"failed",job_type:"finalist_pack",delivery_mode:"gmail",team_status:"approved",attempts:1};
 expect(evaluateEmailRetryEligibility({...job,gmailReserved:true}).eligible).toBe(false);
 expect(evaluateEmailRetryEligibility({...job,team_status:"cancelled"}).eligible).toBe(false);
});
