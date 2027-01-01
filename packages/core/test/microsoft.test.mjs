import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const require = createRequire(import.meta.url);
const ms = require("../src/services/microsoft.js");
const secrets = require("../src/services/secrets.js");
const { PublicClientApplication } = require("@azure/msal-node");
const email = "demo@outlook.com";
const account = { provider: "outlook", email, raw: { microsoft: { name: "example", store:"keychain" } },
  imap:{host:"outlook.office365.com", port:993, secure:true}, smtp:{host:"smtp.office365.com", port:587, secure:false} };
beforeEach(() => {
  vi.stubEnv("MAIL_USE_MICROSOFT_CLIENT_ID", "11111111-2222-3333-4444-555555555555");
  vi.stubEnv("MAILBOX_INTERNAL_TEST_MODE","0");
  vi.stubEnv("MAILBOX_ALLOW_INSECURE_TLS","0");
  vi.spyOn(secrets,"get").mockReturnValue("fake-cache");
  vi.spyOn(secrets,"updateKeychain").mockReturnValue(true);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
it("leaves existing password accounts alone",async()=>{
  const plain={email,password:"sample"};
  expect(await ms.authorize(plain)).toBe(plain);
  expect(ms.auth(plain)).toEqual({user:email,pass:"sample"});
  expect(secrets.get).not.toHaveBeenCalled();
});
it("rejects an unresolved cache and refuses plaintext storage",async()=>{
  expect(()=>ms.auth(account)).toThrow();
  await expect(ms.authorize({...account,raw:{microsoft:{store:"file"}}})).rejects.toThrow();
  expect(secrets.get).not.toHaveBeenCalled();
});
it.runIf(process.platform==="darwin")("renews once, restricts recipients and keeps tokens out of serialized accounts",async()=>{
  const cache = { deserialize:vi.fn(), serialize:()=>"next-cache", getAccountByUsername:async()=>({username:email}) };
  vi.spyOn(PublicClientApplication.prototype,"getTokenCache").mockReturnValue(cache);
  const renew=vi.spyOn(PublicClientApplication.prototype,"acquireTokenSilent").mockResolvedValue({accessToken:"fake-token",account:{username:email}});
  await expect(ms.authorize({...account,smtp:{...account.smtp,host:"example.net"}})).rejects.toThrow();
  expect(secrets.get).not.toHaveBeenCalled();
  const [a,b]=await Promise.all([ms.authorize(account),ms.authorize(account)]);
  expect(renew).toHaveBeenCalledTimes(1);
  expect(secrets.updateKeychain).toHaveBeenCalledWith(account.raw.microsoft,email,"next-cache");
  expect(ms.auth(a)).toEqual({user:email,accessToken:"fake-token"});
  expect(ms.auth(b,true)).toEqual({type:"OAuth2",user:email,accessToken:"fake-token"});
  expect(JSON.stringify(a)).not.toContain("fake-token");
  renew.mockResolvedValue({accessToken:"fake-token",account:{username:"different@example.org"}});
  await expect(ms.authorize(account)).rejects.toThrow();
});
it("does not interact with the browser when disabled",async()=>{
  vi.stubEnv("MAIL_USE_MICROSOFT_CLIENT_ID","");
  expect(await ms.login(email)).toMatchObject({success:false,error_code:"unsupported_provider"});
  expect(secrets.get).not.toHaveBeenCalled();
});
it("does not allow a file fallback when storing an OAuth cache",()=>{
  const accounts = require("../src/services/accounts.js");
  expect(accounts.saveAccount({email,provider:"outlook"},{store:"file",microsoftCache:"example"})).toMatchObject({success:false,error_code:"invalid_argument"});
});
