import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { authHandler } from "@/lib/auth/handlers";
import { POST as accountEmailPOST } from "@/app/api/account/email/route";
import { verifyAdminClearance } from "@/lib/auth/adminAuth";
import { tokenHash } from "@/lib/auth/session";

const uid="11111111-1111-4111-8111-111111111111";
const token=Buffer.from("{}").toString("base64url")+"."+Buffer.from(JSON.stringify({sub:uid,aal:"aal1",exp:Math.floor(Date.now()/1000)+3600})).toString("base64url")+".fixture";
const password = "CorrectFixturePassword!";
const user={id:uid,email:"staff@example.com",email_confirmed_at:"2026-01-01T00:00:00Z",aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{},created_at:"2026-01-01T00:00:00Z"};
let mockUser: any = user;
let savedProfile: any = null;
const origin = "http://localhost:3000";
function request(path:string,method="GET",body?:unknown,cookie="") {
 return new NextRequest(origin+"/api/"+path,{method,headers:{"Content-Type":"application/json",cookie,...(path.startsWith("admin/") && method!=="GET"?{origin}:{})},...(body?{body:JSON.stringify(body)}:{})});
}
let active=true,contactVerified=true,scope="admin",storageFailure=false,revocationFailure=false,freshVerification=false;
let credentialChanged=false;
let credentialEvents:string[]=[];
let staffReads=0,userReads=0;
beforeEach(()=>{
 process.env.APP_ENV="staging";process.env.APP_URL=origin;process.env.NEXT_PUBLIC_SUPABASE_URL="https://fixture.supabase.invalid";process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY="fixture-anon";process.env.SUPABASE_SERVICE_ROLE_KEY="fixture-service";
 mockUser=user;savedProfile=null;
 active=true;contactVerified=true;scope="admin";storageFailure=false;revocationFailure=false;freshVerification=false;
 credentialChanged=false;credentialEvents=[];staffReads=0;userReads=0;
 vi.stubGlobal("fetch",vi.fn(async(input:any,init?:RequestInit)=>{
  const url=String(input instanceof Request?input.url:input),method=init?.method||"GET";
  const response=(body:any,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
  if(url.includes("/rpc/consume_auth_rate_limit"))return response(true);
  if(url.includes("/auth/v1/otp"))return response({});
  if(url.includes("/auth/v1/admin/users/")){credentialChanged=true;credentialEvents.push("password");return response({user:mockUser});}
  if(url.includes("/auth/v1/token")){
   const credentials = JSON.parse(String(init?.body));
   if (credentials.password !== password) return response({ code: "invalid_credentials", msg: "Invalid credentials" }, 400);
   return response({access_token:token,refresh_token:"fixture-refresh",expires_in:3600,token_type:"bearer",
    user:contactVerified?mockUser:{...mockUser,email_confirmed_at:null}});
  }
  if(url.includes("/auth/v1/user")){
   if(method==="PUT"){
    const payload=JSON.parse(String(init?.body||"{}"));
    return response({...mockUser,new_email:payload.email});
   }
   userReads++;return response(mockUser);
  }
  if(url.includes("/auth/v1/verify")){
   const payload=JSON.parse(String(init?.body||"{}"));
   if(payload.token!=="123456")return response({msg:"Invalid token"},400);
   mockUser={...mockUser,email:payload.email,email_confirmed_at:"2026-01-01T00:00:00Z"};
   return response({access_token:token,refresh_token:"fixture-refresh",expires_in:3600,token_type:"bearer",user:mockUser});
  }
  if(url.includes("/rest/v1/admin_users")){staffReads++;return response(active?{id:"staff-id",email:mockUser.email,name:"Fixture Staff",role:"SUPER_ADMIN",is_active:true}:null);}
  if(url.includes("/rest/v1/auth_sessions")) {
   if(storageFailure)return response({message:"database unavailable"},503);
   if(method==="GET")return response(scope==="admin"?{user_id:uid,expires_at:new Date(Date.now()+3600000).toISOString(),verification_expires_at:freshVerification?new Date(Date.now()+600000).toISOString():null}:null);
   if(method==="PATCH"){freshVerification=false;return response({user_id:uid});}
   if(method==="DELETE"){credentialEvents.push("revoke");return revocationFailure?response({message:"unavailable"},503):response(null);}
   return response(null);
  }
  if(url.includes("/rest/v1/customer_profiles")){
   if(method==="POST"){
    const payload=JSON.parse(String(init?.body||"{}"));
    savedProfile={address_line1:"",subdistrict:"",city:"",province:"",postal_code:"",...payload};
    return response(savedProfile,201);
   }
   if(method==="PATCH"){
    const payload=JSON.parse(String(init?.body||"{}"));
    savedProfile={...(savedProfile||{id:uid,user_id:uid,email:mockUser.email,full_name:"Fixture",phone:"",address_line1:"",subdistrict:"",city:"",province:"",postal_code:""}),...payload};
    return response(savedProfile);
   }
   if(savedProfile===null && mockUser!==user)return response(null);
   return response(savedProfile||{id:uid,user_id:uid,email:mockUser.email,full_name:"Fixture",phone:"",address_line1:"",subdistrict:"",city:"",province:"",postal_code:""});
  }
  throw new Error("Unexpected fixture request: "+url);
 }));
});
describe("live provider adapter with offline HTTP fixtures",()=>{
 it("does not change credentials if session revocation cannot commit",async()=>{
  freshVerification=true;revocationFailure=true;
  const response=await authHandler("reset-password")(request("auth/reset-password","POST",{password:"ChangedFixturePassword!"},"tethera_customer_token="+token));
  expect(response.status).toBe(503);expect(credentialChanged).toBe(false);
 });
 it("revokes existing sessions before changing the provider password",async()=>{
  freshVerification=true;
  const response=await authHandler("reset-password")(request("auth/reset-password","POST",{password:"ChangedFixturePassword!"},"tethera_customer_token="+token));
  expect(response.status).toBe(200);expect(credentialEvents).toEqual(["revoke","password"]);
 });
 it("issues a staff cookie after password, confirmed contact and active staff checks",async()=>{
  const response=await authHandler("admin-login")(request("admin/auth","POST",{identifier:user.email,password}));
  expect(response.status).toBe(200);
  expect(response.cookies.get("tethera_admin_token")?.value).toBe(token);
  expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  expect(staffReads).toBe(1);
  expect(await response.json()).not.toHaveProperty("token");
 });
 it("verifies each staff request with provider and current server-side role",async()=>{
  const req=request("admin/orders","GET",undefined,"tethera_admin_token="+token);
  expect((await verifyAdminClearance(req)).authorized).toBe(true);
  active=false;
  expect((await verifyAdminClearance(req)).authorized).toBe(false);
  expect(staffReads).toBe(2);expect(userReads).toBe(2);
 });
 it("rejects an unconfirmed account even with the correct password",async()=>{
  contactVerified=false;
  const response=await authHandler("admin-login")(request("admin/auth","POST",{identifier:user.email,password}));
  expect(response.status).toBe(403);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(staffReads).toBe(0);
 });
 it("requires a revocation registry entry and never accepts provider token alone",async()=>{
  scope="missing";
  expect((await verifyAdminClearance(request("admin/orders","GET",undefined,"tethera_admin_token="+token))).authorized).toBe(false);
  expect(userReads).toBe(0);
 });
 it("fails closed on session storage errors",async()=>{
  storageFailure=true;
  const response=await authHandler("admin-me")(request("admin/auth","GET",undefined,"tethera_admin_token="+token));
  expect(response.status).toBe(503);
 });
 it("does not expose verification codes from the live OTP adapter",async()=>{
  const response=await authHandler("send-otp")(request("auth/send-otp","POST",{identifier:"buyer@example.com"}));
  expect(response.status).toBe(200);
  const data=await response.json();expect(data).not.toHaveProperty("demoCode");expect(data).not.toHaveProperty("code");
 });
 it("rejects a confirmed account without an active staff record",async()=>{
  active=false;
  const response=await authHandler("admin-login")(request("admin/auth","POST",{identifier:user.email,password}));
  expect(response.status).toBe(403);expect(response.headers.get("set-cookie")).toBeNull();
 });
 it("rejects an incorrect password without looking up a staff role",async()=>{
  const response=await authHandler("admin-login")(request("admin/auth","POST",{identifier:user.email,password:"IncorrectFixturePassword!"}));
  expect(response.status).toBe(401);
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(staffReads).toBe(0);
 });
 it("completes phone-OTP registration when GoTrue returns user.phone without a leading plus",async()=>{
  freshVerification=true;
  mockUser={id:uid,email:"",email_confirmed_at:null,phone:"628123456789",phone_confirmed_at:"2026-01-01T00:00:00Z",aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{},created_at:"2026-01-01T00:00:00Z"};
  const response=await authHandler("register")(request("auth/register","POST",{
   phone:"08123456789",password:"PhoneSignupPass123!",fullName:"Phone Buyer",termsAccepted:true,
  },"tethera_customer_token="+token));
  expect(response.status).toBe(200);
  const body=await response.json();
  expect(body.user.phone).toBe("+628123456789");
 });
 it("verifies and attaches a real notification email for a phone-registered account",async()=>{
  mockUser={id:uid,email:"",email_confirmed_at:null,phone:"628123456789",phone_confirmed_at:"2026-01-01T00:00:00Z",aud:"authenticated",role:"authenticated",app_metadata:{},user_metadata:{},created_at:"2026-01-01T00:00:00Z"};
  savedProfile={id:uid,user_id:uid,email:"628123456789@phone.invalid",full_name:"Phone Buyer",phone:"+628123456789",address_line1:"",subdistrict:"",city:"",province:"",postal_code:""};
  const sendRes=await accountEmailPOST(request("account/email","POST",{action:"send",email:"phone.buyer@example.com"},"tethera_customer_token="+token));
  expect(sendRes.status).toBe(200);
  const badRes=await accountEmailPOST(request("account/email","POST",{action:"verify",email:"phone.buyer@example.com",code:"000000"},"tethera_customer_token="+token));
  expect(badRes.status).toBe(400);
  const verifyRes=await accountEmailPOST(request("account/email","POST",{action:"verify",email:"phone.buyer@example.com",code:"123456"},"tethera_customer_token="+token));
  expect(verifyRes.status).toBe(200);
  const data=await verifyRes.json();
  expect(data.user.email).toBe("phone.buyer@example.com");
 });
});
