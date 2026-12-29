/** MCP-20: cria APENAS dados locais. Credenciais fictícias só valem no PostgreSQL/PostgREST local. */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";
const PG = process.env.MCP17_PG!;
if (!/@127\.0\.0\.1:/.test(PG ?? "")) throw new Error("Só banco local");
const id = (n:number) => `10000000-0000-4000-8000-${String(n).padStart(12,"0")}`;
const b64 = (x:unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
const jwt = (sub:string) => {
  const h=b64({alg:"HS256",typ:"JWT"}), p=b64({sub,role:"authenticated",exp:Math.floor(Date.now()/1000)+3600});
  return `${h}.${p}.${createHmac("sha256","segredo-local-de-teste-com-mais-de-32-caracteres").update(`${h}.${p}`).digest("base64url")}`;
};
const users = Object.fromEntries(["adminA","moderatorA","executorA","requesterA","extraA","adminB","moderatorB","executorB","requesterB","extraB"].map((name,i)=>[name,{id:id(i+1),token:jwt(id(i+1))}]));
let sql = "";
for (let i=1;i<=10;i++) sql+=`insert into profiles(id,full_name) values('${id(i)}','Pessoa Fictícia ${i}');`;
for (const [t,b,u,label] of [[11,10,1,'A'],[13,12,6,'B']] as const) {
 sql+=`insert into teams(id,name,access_code,created_by) values('${id(t)}','MCP TESTE ${label}','CODIGO FICTICIO ${label}','${id(u)}');`;
 sql+=`insert into boards(id,team_id,name,created_by) values('${id(b)}','${id(t)}','Quadro ${label}','${id(u)}');`;
}
for (const [u,t,role,b] of [[1,11,'admin',10],[2,11,'moderator',10],[3,11,'executor',10],[4,11,'requester',10],[5,11,'executor',null],[6,13,'admin',12],[7,13,'moderator',12],[8,13,'executor',12],[9,13,'requester',12],[10,13,'executor',null]] as const) {
 sql+=`insert into team_members(team_id,user_id,role) values('${id(t)}','${id(u)}','${role}');`;
 if(b)sql+=`insert into board_members(board_id,user_id,role) values('${id(b)}','${id(u)}','${role}');`;
}
for(const [n,name] of [[40,'Backlog'],[41,'Fazendo'],[42,'Entregue']] as const) {
 sql+=`insert into demand_statuses(id,name) values('${id(n)}','${name}');`;
 for(const b of [10,12])sql+=`insert into board_statuses(board_id,status_id,position) values('${id(b)}','${id(n)}',${n-40});`;
}
execFileSync('psql',[PG,'-v','ON_ERROR_STOP=1','-c',sql],{stdio:'pipe',env:{PATH:process.env.PATH!,PGSSLMODE:'disable'}});
writeFileSync('/tmp/mcp20-local.json',JSON.stringify({teamA:id(11),boardA:id(10),teamB:id(13),boardB:id(12),users}));
console.log("Dez contas fictícias, duas equipes, dois quadros e três etapas criados só no banco local.");
