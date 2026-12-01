---- MODULE AuthLifecycle ----
\* The credentials of ONE account: its password, the session of two browsers and one API key.
\* Mirrors src/db/services/{session,user,api-key}.service.ts and the handlers that call them in
\* src/actions/{auth,profile,admin}.ts, src/api/auth.ts and src/commands/reset-password.ts.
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
\* issuer: who issued the key: "owner", "login" (the API login), "admin" (for this user), or "none".
\* keyOld: the key was issued before the last password change or reset.
Live(s) == sess[s] \in {"fresh", "aging"}
NoSessions == [s \in Sessions |-> "none"]
NoneOld == [s \in Sessions |-> FALSE]

Init == user = "active" /\ sess = NoSessions /\ key = "none"
        /\ old = NoneOld /\ issuer = "none" /\ keyOld = FALSE

\* auth.login: verifyPassword(), then session.create(). The token is always new.
WebLogin == user = "active" /\ sess["web"] = "none"
            /\ sess' = [sess EXCEPT !["web"] = "fresh"]
            /\ UNCHANGED <<user, key, old, issuer, keyOld>>
\* POST /api/auth/login: one call issues an API key and a session cookie.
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
\* auth.logout: session.delete({ token }), this browser only. It asks for no valid session.
Logout(s) == sess[s] # "none" /\ sess' = [sess EXCEPT ![s] = "none"] /\ old' = [old EXCEPT ![s] = FALSE]
             /\ UNCHANGED <<user, key, issuer, keyOld>>
\* profile.logoutEverywhere, and POST /api/auth/logout with the cookie: session.delete({ username }).
LogoutEverywhere(s) == Live(s) /\ sess' = NoSessions /\ old' = NoneOld
                       /\ UNCHANGED <<user, key, issuer, keyOld>>
\* POST /api/auth/logout with a Bearer key: session.delete({ username }) and apiKey.delete() of that key.
ApiLogoutByKey == key # "none" /\ sess' = NoSessions /\ old' = NoneOld
                  /\ key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE /\ UNCHANGED user
\* admin.forceLogout: session.delete({ username }) by an admin. It never refuses.
ForceLogout == sess' = NoSessions /\ old' = NoneOld /\ UNCHANGED <<user, key, issuer, keyOld>>
\* auth.createApiKey: apiKey.create() by the owner. The request renews the session it came with,
\* as every authenticated request does (sessionMiddleware calls validateSession()).
CreateApiKey(s) == Live(s) /\ key = "none" /\ key' = "live" /\ issuer' = "owner"
                   /\ sess' = [sess EXCEPT ![s] = "fresh"]
                   /\ UNCHANGED <<user, old, keyOld>>
\* POST /api/api-key by an admin with createdBy set to this user: api-key.manage has admin: true.
AdminCreatesApiKey == user = "active" /\ key = "none" /\ key' = "live" /\ issuer' = "admin"
                      /\ UNCHANGED <<user, sess, old, keyOld>>
\* auth.revokeApiKey: apiKey.delete(), by the owner or an admin.
RevokeApiKey == key # "none" /\ key' = "none" /\ issuer' = "none" /\ keyOld' = FALSE
                /\ UNCHANGED <<user, sess, old>>
\* profile.changePassword: user.changePassword() sweeps the sessions, then the action opens a new
\* one for this browser. API keys are left alone.
ChangePassword(s) == Live(s)
                     /\ sess' = [t \in Sessions |-> IF t = s THEN "fresh" ELSE "none"]
                     /\ old' = NoneOld /\ keyOld' = (key # "none")
                     /\ UNCHANGED <<user, key, issuer>>
\* POST /api/user/me/change-password, by cookie or by Bearer key: the same sweep, no new session.
ApiChangePassword == ((\E s \in Sessions : Live(s)) \/ key # "none")
                     /\ sess' = NoSessions /\ old' = NoneOld /\ keyOld' = (key # "none")
                     /\ UNCHANGED <<user, key, issuer>>
\* user.changePassword() refuses when currentPassword is not the current one.
ChangePasswordWithWrongPassword == FALSE /\ UNCHANGED vars
\* admin.resetPassword: user.resetPassword() sweeps the sessions too.
ResetPassword == user = "active" /\ sess' = NoSessions /\ old' = NoneOld
                 /\ keyOld' = (key # "none") /\ UNCHANGED <<user, key, issuer>>
\* manage reset-password: user.updatePassword(), which sweeps nothing.
ManageResetPassword == user = "active" /\ old' = [s \in Sessions |-> sess[s] # "none"]
                       /\ keyOld' = (key # "none") /\ UNCHANGED <<user, sess, key, issuer>>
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
        \/ ApiLogoutByKey
        \/ ForceLogout
        \/ \E s \in Sessions : CreateApiKey(s)
        \/ AdminCreatesApiKey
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
\* Only the owner issues a key that acts as the account.
OnlyTheOwnerIssuesKeys == issuer # "admin"
\* A deleted account has no credential left.
DeletedUserHasNoCredentials == user = "deleted" => sess = NoSessions /\ key = "none"
\* Logging out of the CLI leaves the browser signed in.
LogoutIsLocal == [][ApiLogoutByKey => sess'["web"] = sess["web"]]_vars
\* When the browser that made the API login logs out, the key of that login goes too.
LogoutEndsTheLoginKey ==
  [][(Logout("api") \/ LogoutEverywhere("api")) /\ issuer = "login" => key' = "none"]_vars
====
