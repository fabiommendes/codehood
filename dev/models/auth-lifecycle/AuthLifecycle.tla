---- MODULE AuthLifecycle ----
\* The credentials of ONE account: its password, the session of two browsers and one API key.
\* Mirrors the auth service, src/db/services/auth.service.ts (db.auth below), and the services it
\* calls, src/db/services/{session,user,api-key}.service.ts. Each handler of src/actions/, src/api/
\* and src/commands/reset-password.ts calls one operation of db.auth and only handles the cookie.
\* The actions describe the code as it is; the rules at the end say what should hold.
\* @traces test/fixtures/models/AuthLifecycle.json
VARIABLES user, sess, key, old, issuer, keyOld
vars == <<user, sess, key, old, issuer, keyOld>>

\* "web" entered through the login form, "api" through POST /api/auth/login (Swagger, or the CLI).
Sessions == {"web", "api"}

\* user: "active" or "deleted".
\* sess[s]: "none", "fresh" (over 15 days left), "aging" (under 15: the next use renews it)
\* or "expired" (past expiresAt, the row still there).
\* key: "none" or "live".
\* @ghost old issuer keyOld
\* The database does not store these three; they only serve the rules.
\* old[s]: the session was opened before the last password change or reset.
\* issuer: who issued the key: "owner", "login" (the API login), or "none". "admin" would be an
\* admin issuing a key that acts as this user; no action does it.
\* keyOld: the key was issued before the last password change or reset.
Live(s) == sess[s] \in {"fresh", "aging"}
NoSessions == [s \in Sessions |-> "none"]
NoneOld == [s \in Sessions |-> FALSE]

Init == user = "active" /\ sess = NoSessions /\ key = "none"
        /\ old = NoneOld /\ issuer = "none" /\ keyOld = FALSE

\* db.auth.login (the login form): verifyPassword(), then session.create(). The token is always new.
WebLogin == user = "active" /\ sess["web"] = "none"
            /\ sess' = [sess EXCEPT !["web"] = "fresh"]
            /\ UNCHANGED <<user, key, old, issuer, keyOld>>
\* db.auth.apiLogin (POST /api/auth/login): one call issues an API key and a session cookie.
ApiLogin == user = "active" /\ sess["api"] = "none" /\ key = "none"
            /\ sess' = [sess EXCEPT !["api"] = "fresh"] /\ key' = "live" /\ issuer' = "login"
            /\ UNCHANGED <<user, old, keyOld>>
\* verifyPassword() refuses any password but the current one, the previous one included.
LoginWithWrongPassword == FALSE /\ UNCHANGED vars
\* validateSession(): a session that has not expired authenticates, and one under half its
\* life gets a new expiry. The row joins User, so the role and the account are read each time.
UseSession(s) == Live(s) /\ sess' = [sess EXCEPT ![s] = "fresh"]
                 /\ UNCHANGED <<user, key, old, issuer, keyOld>>
\* validateSession(): an expired session authenticates nothing, and the call deletes its row.
\* Any request that carries the cookie does it, whatever it was trying to do.
UseExpiredSession(s) == sess[s] = "expired" /\ sess' = [sess EXCEPT ![s] = "none"]
                        /\ old' = [old EXCEPT ![s] = FALSE]
                        /\ UNCHANGED <<user, key, issuer, keyOld>>
\* validateApiKey(): a key has no expiry.
UseKey == key # "none" /\ UNCHANGED vars
\* @env 16 days go by with nobody using the sessions: SESSION_TTL_MS is 30 days.
Wait == (\E s \in Sessions : Live(s))
        /\ sess' = [s \in Sessions |-> CASE sess[s] = "fresh" -> "aging"
                                           [] sess[s] = "aging" -> "expired"
                                           [] OTHER -> sess[s]]
        /\ UNCHANGED <<user, key, old, issuer, keyOld>>
\* db.auth.logout (the logout button, and POST /api/auth/logout with the cookie):
\* session.delete({ token }), this browser only. It asks for no valid session.
Logout(s) == sess[s] # "none" /\ sess' = [sess EXCEPT ![s] = "none"] /\ old' = [old EXCEPT ![s] = FALSE]
             /\ UNCHANGED <<user, key, issuer, keyOld>>
\* db.auth.logoutByKey (POST /api/auth/logout with a Bearer key): apiKey.delete() of that key.
\* No session is touched.
LogoutByKey == key # "none" /\ key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE
               /\ UNCHANGED <<user, sess, old>>
\* db.auth.revokeSessions by the owner (the profile page, POST /api/auth/revoke-sessions):
\* session.delete({ username }). API keys are left alone.
LogoutEverywhere(s) == Live(s) /\ sess' = NoSessions /\ old' = NoneOld
                       /\ UNCHANGED <<user, key, issuer, keyOld>>
\* db.auth.revokeSessions by an admin: the same sweep. It never refuses.
ForceLogout == sess' = NoSessions /\ old' = NoneOld /\ UNCHANGED <<user, key, issuer, keyOld>>
\* db.auth.revokeApiKeys by the owner (the profile page, POST /api/auth/revoke-api-keys):
\* apiKey.deleteMany({ createdBy }). Sessions are left alone; the one the request came with is
\* renewed, as in CreateApiKey.
RevokeAllApiKeys(s) == Live(s) /\ key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE
                       /\ sess' = [sess EXCEPT ![s] = "fresh"] /\ UNCHANGED <<user, old>>
\* db.auth.revokeApiKeys by an admin: the same sweep. It never refuses.
ForceRevokeApiKeys == key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE
                      /\ UNCHANGED <<user, sess, old>>
\* db.auth.createApiKey: apiKey.create() for the actor. The request renews the session it came
\* with, as every authenticated request does (sessionMiddleware calls validateSession()). Nobody
\* issues a key for someone else: api-key.create has no admin branch.
CreateApiKey(s) == Live(s) /\ key = "none" /\ key' = "live" /\ issuer' = "owner"
                   /\ sess' = [sess EXCEPT ![s] = "fresh"]
                   /\ UNCHANGED <<user, old, keyOld>>
\* db.auth.revokeApiKey: apiKey.delete(), by the owner or an admin.
RevokeApiKey == key # "none" /\ key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE
                /\ UNCHANGED <<user, sess, old>>
\* db.auth.changePassword (the profile page): user.changePassword() sweeps the sessions, then a
\* new one is opened for this browser. API keys are left alone.
ChangePassword(s) == Live(s)
                     /\ sess' = [t \in Sessions |-> IF t = s THEN "fresh" ELSE "none"]
                     /\ old' = NoneOld /\ keyOld' = (key # "none")
                     /\ UNCHANGED <<user, key, issuer>>
\* db.auth.apiChangePassword (POST /api/user/me/change-password), by cookie or by Bearer key: the
\* same sweep, no new session.
ApiChangePassword == ((\E s \in Sessions : Live(s)) \/ key # "none")
                     /\ sess' = NoSessions /\ old' = NoneOld /\ keyOld' = (key # "none")
                     /\ UNCHANGED <<user, key, issuer>>
\* user.changePassword() refuses when currentPassword is not the current one.
ChangePasswordWithWrongPassword == FALSE /\ UNCHANGED vars
\* db.auth.resetPassword by an admin: user.resetPassword() sweeps the sessions too.
ResetPassword == user = "active" /\ sess' = NoSessions /\ old' = NoneOld
                 /\ keyOld' = (key # "none") /\ UNCHANGED <<user, key, issuer>>
\* manage reset-password: db.auth.resetPassword as SYSTEM, the same sweep as the admin's.
ManageResetPassword == user = "active" /\ sess' = NoSessions /\ old' = NoneOld
                       /\ keyOld' = (key # "none") /\ UNCHANGED <<user, key, issuer>>
\* user.delete(), SYSTEM only: Session and ApiKey rows go with the user (onDelete: Cascade).
DeleteUser == user = "active" /\ user' = "deleted" /\ sess' = NoSessions /\ old' = NoneOld
              /\ key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE

Next == \/ WebLogin
        \/ ApiLogin
        \/ LoginWithWrongPassword
        \/ \E s \in Sessions : UseSession(s)
        \/ \E s \in Sessions : UseExpiredSession(s)
        \/ UseKey
        \/ Wait
        \/ \E s \in Sessions : Logout(s)
        \/ \E s \in Sessions : LogoutEverywhere(s)
        \/ LogoutByKey
        \/ ForceLogout
        \/ \E s \in Sessions : RevokeAllApiKeys(s)
        \/ ForceRevokeApiKeys
        \/ \E s \in Sessions : CreateApiKey(s)
        \/ RevokeApiKey
        \/ \E s \in Sessions : ChangePassword(s)
        \/ ApiChangePassword
        \/ ChangePasswordWithWrongPassword
        \/ ResetPassword
        \/ ManageResetPassword
        \/ DeleteUser

\* A new password ends every session opened under the previous one.
PasswordChangeEndsOldSessions == \A s \in Sessions : Live(s) => ~old[s]
\* A new password ends every API key issued under the previous one.
PasswordChangeEndsOldKeys == ~keyOld
\* Only the owner issues a key that acts as the account: by hand or by logging in.
OnlyTheOwnerIssuesKeys == key # "none" => issuer \in {"owner", "login"}
\* A deleted account has no credential left.
DeletedUserHasNoCredentials == user = "deleted" => sess = NoSessions /\ key = "none"
\* A logout ends only the credential that asked for it: logging out of the CLI leaves every
\* browser signed in, and logging out of a browser leaves the other browser and the key alone.
LogoutIsLocal ==
  [][/\ (LogoutByKey => sess' = sess)
     /\ \A s \in Sessions :
          Logout(s) => key' = key /\ \A t \in Sessions \ {s} : sess'[t] = sess[t]]_vars
\* When the browser that made the API login logs out, the key of that login goes too.
LogoutEndsTheLoginKey ==
  [][(Logout("api") \/ LogoutEverywhere("api")) /\ issuer = "login" => key' = "none"]_vars
====
