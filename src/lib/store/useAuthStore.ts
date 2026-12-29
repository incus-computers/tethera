"use client";
import { create } from "zustand";
import { CustomerProfile, RegistrationInput } from "../types/customer";
import { useLocationStore } from "./useLocationStore";
import { useCartStore } from "./useCartStore";
import { pendingCheckoutKey } from "../checkout/pendingCheckout";

export const customerSignOutKey = "incus_customer_signed_out";
const signOutFailure = "Could not sign out. Please retry.";
const legacySessionKey = "tethera_customer_session";

interface AuthState {
 user:CustomerProfile|null; isAuthenticated:boolean; isLoading:boolean; error:string|null;
 isSigningOut:boolean; signOutError:string|null; signOutVersion:number;
 login:(identifier:string,password?:string)=>Promise<{success:boolean;error?:string}>;
 register:(input:RegistrationInput)=>Promise<{success:boolean;error?:string;message?:string}>;
 updateProfile:(updates:Partial<CustomerProfile>)=>Promise<{success:boolean;error?:string}>;
 logout:()=>Promise<boolean>; finishSignOut:()=>void; initSession:()=>Promise<void>; clearError:()=>void;
}
let epoch=0;
export const useAuthStore=create<AuthState>((set,get)=>({
 user:null,isAuthenticated:false,isLoading:false,error:null,
 isSigningOut:false,signOutError:null,signOutVersion:0,
 initSession:async()=>{
   if (get().isSigningOut) return;
   const current=epoch;
   try { localStorage.removeItem(legacySessionKey); } catch { /* Browser storage is optional. */ }
   try { const response=await fetch("/api/auth/me",{cache:"no-store"});const data=await response.json();
     if(current===epoch) set({user:response.ok?data.user:null,isAuthenticated:response.ok,isLoading:false});
   } catch {if(current===epoch)set({user:null,isAuthenticated:false,isLoading:false});}
 },
 login:async(identifier,password)=>{
   ++epoch;set({isLoading:true,error:null});
   try {const response=await fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({identifier,password})});const data=await response.json();
     if(!response.ok)throw new Error(data.error);
     set({user:data.user,isAuthenticated:true,isLoading:false});void fetch("/api/wishlist/merge",{method:"POST"}).catch(()=>{});return {success:true};
   }catch(error){const message=error instanceof Error?error.message:"Sign-in failed.";set({user:null,isAuthenticated:false,isLoading:false,error:message});return {success:false,error:message};}
 },
 register:async(input)=>{
   ++epoch;set({isLoading:true,error:null});
   try{const response=await fetch("/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});const data=await response.json();if(!response.ok)throw new Error(data.error);
     set({user:data.user,isAuthenticated:true,isLoading:false});void fetch("/api/wishlist/merge",{method:"POST"}).catch(()=>{});return {success:true};
   }catch(error){const message=error instanceof Error?error.message:"Registration failed.";set({isLoading:false,error:message});return {success:false,error:message};}
 },
 updateProfile:async(updates)=>{
   if(!get().user)return {success:false,error:"Sign in first."};
   const version = get().signOutVersion;
   try{const response=await fetch("/api/account/update",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({updates})});const data=await response.json();if(!response.ok)throw new Error(data.error);
     if (version !== get().signOutVersion) return {success:false,error:"Sign in first."};
     set({user:data.user});return {success:true};
   }catch(error){return {success:false,error:error instanceof Error?error.message:"Update failed."};}
 },
 logout:async()=>{
   if (get().isSigningOut) return false;
   const version = get().signOutVersion;
   ++epoch;
   set({isSigningOut:true,signOutError:null});
   try {
     const response = await fetch("/api/auth/logout", {method:"POST"});
     if (!response.ok || (await response.json()).success !== true) throw new Error(signOutFailure);
   } catch {
     if (version !== get().signOutVersion) return true;
     set({isSigningOut:false,signOutError:signOutFailure});
     return false;
   }
   if (version === get().signOutVersion) {
     try {
       localStorage.setItem(customerSignOutKey, `${Date.now()}-${Math.random()}`);
     } catch { /* Sign-out still succeeds when cross-tab storage is blocked. */ }
     get().finishSignOut();
   }
   return true;
 },
 finishSignOut:()=>{
   ++epoch;
   useLocationStore.getState().clearLocation();
   try {
     useCartStore.getState().clearCart();
   } catch { /* Browser storage is optional. */ }
   try { localStorage.removeItem(legacySessionKey); } catch { /* Browser storage is optional. */ }
   try {
     sessionStorage.removeItem(pendingCheckoutKey);
     sessionStorage.removeItem("tethera_last_order");
   } catch { /* Browser storage is optional. */ }
   set(state=>({user:null,isAuthenticated:false,isLoading:false,error:null,
     isSigningOut:false,signOutError:null,signOutVersion:state.signOutVersion+1}));
 },
 clearError:()=>set({error:null})
}));
