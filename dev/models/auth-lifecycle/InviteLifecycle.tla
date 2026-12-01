---- MODULE InviteLifecycle ----
\* ONE invite and two people who hold its link: the invitee, who owns the invited address E,
\* and a stranger, who owns the address X.
\* Mirrors src/db/services/invite.service.ts (create, update, delete, redeem, checkRedeemable),
\* the "invite.create" permission and auth.acceptInvite / auth.joinWithInvite in src/actions/auth.ts.
\* The actions describe the code as it is; the rules at the end say what should hold.
\* @traces test/fixtures/models/InviteLifecycle.json
EXTENDS Naturals
VARIABLES inv, creator, kind, irole, cap, expired, acct, strangerHasE, redeemed, slip
vars == <<inv, creator, kind, irole, cap, expired, acct, strangerHasE, redeemed, slip>>

People == {"invitee", "stranger"}
\* @enum InviteKind
Kinds == {"PERSONAL", "CLASSROOM"}
\* @enum Role
Roles == {"ADMIN", "INSTRUCTOR", "STUDENT"}
\* maxUses: "one" is 1, "many" is null (no limit).
Caps == {"one", "many"}
\* ROLE_RANK in src/auth/actor.ts
Rank(r) == CASE r = "STUDENT" -> 0 [] r = "INSTRUCTOR" -> 1 [] r = "ADMIN" -> 2

\* inv: "none", "live" or "revoked". creator: the role of who created it.
\* acct[p]: the role of p's account, or "none". strangerHasE: the stranger's account has address E.
\* redeemed: who has an InviteRedemption row.
\* @ghost creator slip
\* slip: why the last accepted redemption should have been refused, or "none".

\* The address p's account has, or would sign up with.
Email(p) == IF p = "invitee" \/ strangerHasE THEN "E" ELSE "X"
\* Some account already has the address E, which is unique.
ETaken == acct["invitee"] # "none" \/ strangerHasE
\* checkRedeemable(): the reason a redemption with address e is refused, or "none".
Refusal(e) == IF expired THEN "expired"
              ELSE IF kind = "PERSONAL" /\ e # "E" THEN "email_mismatch"
              ELSE IF cap = "one" /\ redeemed # {} THEN "exhausted"
              ELSE "none"
\* What the rules say about the same redemption, written apart from Refusal.
Slip == IF expired THEN "expired"
        ELSE IF cap = "one" /\ redeemed # {} THEN "exhausted"
        ELSE "none"

Init == inv = "none" /\ creator = "ADMIN" /\ kind = "PERSONAL" /\ irole = "STUDENT" /\ cap = "one"
        /\ expired = FALSE /\ acct = [p \in People |-> "none"] /\ strangerHasE = FALSE
        /\ redeemed = {} /\ slip = "none"

\* invite.create(): the "invite.create" permission (an admin invites anyone but an admin, an
\* instructor only students) and inviteCreate (CLASSROOM is for students; PERSONAL is single-use).
CreateInvite(c, k, r, m) ==
  /\ inv = "none"
  /\ (c = "ADMIN" /\ r # "ADMIN") \/ (c = "INSTRUCTOR" /\ r = "STUDENT")
  /\ k = "CLASSROOM" => r = "STUDENT"
  /\ k = "PERSONAL" => m = "one"
  /\ inv' = "live" /\ creator' = c /\ kind' = k /\ irole' = r /\ cap' = m
  /\ UNCHANGED <<expired, acct, strangerHasE, redeemed, slip>>
\* auth.acceptInvite: p signs up with address e. user.create() and invite.redeem() in one
\* transaction; the new account gets invitedRole. Nothing proves that p owns e.
AcceptInvite(p, e) ==
  /\ inv = "live" /\ acct[p] = "none"
  /\ p = "invitee" => e = "E"
  /\ e = "E" => ~ETaken
  /\ Refusal(e) = "none"
  /\ acct' = [acct EXCEPT ![p] = irole]
  /\ strangerHasE' = (strangerHasE \/ (p = "stranger" /\ e = "E"))
  /\ redeemed' = redeemed \cup {p} /\ slip' = Slip
  /\ UNCHANGED <<inv, creator, kind, irole, cap, expired>>
\* auth.joinWithInvite: p, already a student, enrolls in the course of a student invite.
\* In this model the student invites carry a course and the others do not.
JoinWithInvite(p) ==
  /\ inv = "live" /\ acct[p] = "STUDENT" /\ irole = "STUDENT"
  /\ p \notin redeemed
  /\ Refusal(Email(p)) = "none"
  /\ redeemed' = redeemed \cup {p} /\ slip' = Slip
  /\ UNCHANGED <<inv, creator, kind, irole, cap, expired, acct, strangerHasE>>
\* @env p gets a student account some other way, with their own address.
SignUpElsewhere(p) ==
  /\ acct[p] = "none"
  /\ p = "invitee" => ~strangerHasE
  /\ acct' = [acct EXCEPT ![p] = "STUDENT"]
  /\ UNCHANGED <<inv, creator, kind, irole, cap, expired, strangerHasE, redeemed, slip>>
\* @env expiresAt goes by: DEFAULT_EXPIRY_MS is 7 days.
InviteExpires == inv = "live" /\ ~expired /\ expired' = TRUE
                 /\ UNCHANGED <<inv, creator, kind, irole, cap, acct, strangerHasE, redeemed, slip>>
\* invite.update({ expiresAt }): a later date also revives an expired invite.
ExtendExpiry == inv = "live" /\ expired' = FALSE
                /\ UNCHANGED <<inv, creator, kind, irole, cap, acct, strangerHasE, redeemed, slip>>
\* invite.update({ maxUses }): a personal invite takes no value but 1. The uses so far are not
\* looked at.
SetMaxUses(m) == inv = "live" /\ (kind = "PERSONAL" => m = "one") /\ cap' = m
                 /\ UNCHANGED <<inv, creator, kind, irole, expired, acct, strangerHasE, redeemed, slip>>
\* invite.delete(): the redemptions cascade, the accounts stay. The row is gone, so its
\* fields go back to the placeholders of Init.
RevokeInvite == inv = "live" /\ inv' = "revoked" /\ redeemed' = {}
                /\ kind' = "PERSONAL" /\ irole' = "STUDENT" /\ cap' = "one" /\ expired' = FALSE
                /\ UNCHANGED <<creator, acct, strangerHasE, slip>>
\* @env the end state: a revoked invite does nothing.
Revoked == inv = "revoked" /\ UNCHANGED vars

Next == \/ \E c \in Roles, k \in Kinds, r \in Roles, m \in Caps : CreateInvite(c, k, r, m)
        \/ \E p \in People, e \in {"E", "X"} : AcceptInvite(p, e)
        \/ \E p \in People : JoinWithInvite(p)
        \/ \E p \in People : SignUpElsewhere(p)
        \/ InviteExpires
        \/ ExtendExpiry
        \/ \E m \in Caps : SetMaxUses(m)
        \/ RevokeInvite
        \/ Revoked

\* No redemption is accepted past maxUses.
NoRedemptionPastMaxUses == slip # "exhausted"
\* No redemption is accepted after expiresAt.
NoRedemptionAfterExpiry == slip # "expired"
\* A personal invite serves only the person it was sent to.
PersonalInviteOnlyForInvitee == inv = "live" /\ kind = "PERSONAL" => redeemed \subseteq {"invitee"}
\* A personal invite is single-use.
PersonalInviteIsSingleUse == inv = "live" /\ kind = "PERSONAL" => cap = "one"
\* Whoever redeems has the invited role, and joining never changes a role.
RedeemerHasInvitedRole == inv = "live" => \A p \in redeemed : acct[p] = irole
\* The invited role is below the role of who created the invite.
InvitedRoleBelowCreator == inv = "live" => Rank(irole) < Rank(creator)
\* A classroom invite only makes students.
ClassroomInviteOnlyStudents == inv = "live" /\ kind = "CLASSROOM" => irole = "STUDENT"
====
