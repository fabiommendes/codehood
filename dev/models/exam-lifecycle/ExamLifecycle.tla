---- MODULE ExamLifecycle ----
\* One EXAM (type EXAM), scheduled and timed, seen by one student who may get a makeup.
\* Mirrors src/services/exam-state.ts and the transitions in src/db/services/exam.service.ts.
VARIABLES status, clock, makeup, mclock, released, attempt
vars == <<status, clock, makeup, mclock, released, attempt>>

\* Every status an exam can have. ARCHIVED has no action here: see the README.
\* @enum ExamStatus
Statuses == {"DRAFT", "ARCHIVED", "SCHEDULED", "ONGOING", "COMPLETED"}
Hidden(s) == s \in {"DRAFT", "ARCHIVED"}

\* examPhase()
Phase(st, cl) ==
  CASE st = "DRAFT" -> "draft"
    [] st = "ARCHIVED" -> "archived"
    [] st = "COMPLETED" -> "closed"
    [] st = "SCHEDULED" /\ cl = "before" -> "upcoming"
    [] cl = "after" -> "closed"
    [] OTHER -> "open"

ClassPhase == Phase(status, clock)
\* personalTiming(): a makeup date turns a visible exam into SCHEDULED on the student's own clock.
PStatus(st) == IF makeup /\ ~Hidden(st) THEN "SCHEDULED" ELSE st
PClock == IF makeup THEN mclock ELSE clock
MyPhase == Phase(PStatus(status), PClock)

Init == status = "DRAFT" /\ clock = "before" /\ makeup = FALSE /\ mclock = "before"
        /\ released = FALSE /\ attempt = "none"

Publish == status = "DRAFT" /\ status' = "SCHEDULED"
           /\ UNCHANGED <<clock, makeup, mclock, released, attempt>>
StartByHand == status = "SCHEDULED" /\ status' = "ONGOING"
               /\ UNCHANGED <<clock, makeup, mclock, released, attempt>>
\* close(), or update with status COMPLETED: closeOpenAttempts spares a student whose own window is open.
CloseExam == status \in {"SCHEDULED", "ONGOING"} /\ status' = "COMPLETED"
             /\ attempt' = (IF attempt = "open"
                              /\ Phase(PStatus("COMPLETED"), PClock) \notin {"open", "upcoming"}
                           THEN "closed" ELSE attempt)
             /\ UNCHANGED <<clock, makeup, mclock, released>>
\* update with status ONGOING; refuseReopeningReleased keeps a released exam closed.
ReopenExam == status = "COMPLETED" /\ status' = "ONGOING"
              /\ (~released \/ Phase("ONGOING", clock) = "closed")
              /\ UNCHANGED <<clock, makeup, mclock, released, attempt>>
\* @env the class clock moves on: before the window, during it, after it.
TimePasses == status # "DRAFT" /\ clock # "after" /\ clock' = (IF clock = "before" THEN "during" ELSE "after")
              /\ UNCHANGED <<status, makeup, mclock, released, attempt>>
\* update with extraTime: the class window ends later, unless that reopens a released exam.
ExtraTime == clock = "after" /\ clock' = "during"
             /\ (~released \/ Phase(status, "during") \notin {"upcoming", "open"})
             /\ UNCHANGED <<status, makeup, mclock, released, attempt>>
\* examException.upsert: refused once grades are released.
GiveMakeup == ~makeup /\ ~released /\ makeup' = TRUE /\ mclock' = "before"
              /\ UNCHANGED <<status, clock, released, attempt>>
\* @env the clock of the makeup moves on.
MakeupTimePasses == makeup /\ mclock # "after"
                    /\ mclock' = (IF mclock = "before" THEN "during" ELSE "after")
                    /\ UNCHANGED <<status, clock, makeup, released, attempt>>
Start == MyPhase = "open" /\ attempt = "none" /\ attempt' = "open"
         /\ UNCHANGED <<status, clock, makeup, mclock, released>>
Submit == MyPhase = "open" /\ attempt = "open" /\ attempt' = "closed"
          /\ UNCHANGED <<status, clock, makeup, mclock, released>>
\* response.update with acceptingSubmissions: true, allowed while the personal window is open or
\* upcoming (a makeup not started yet: the student carries on at its date).
ReopenAttempt == MyPhase \in {"open", "upcoming"} /\ attempt = "closed" /\ attempt' = "open"
                 /\ UNCHANGED <<status, clock, makeup, mclock, released>>
\* releaseGrades(): the class phase is closed and no makeup window is upcoming or open.
Release == ~released /\ ClassPhase = "closed"
           /\ ~(makeup /\ MyPhase \in {"upcoming", "open"})
           /\ released' = TRUE
           /\ UNCHANGED <<status, clock, makeup, mclock, attempt>>

Next == Publish \/ StartByHand \/ CloseExam \/ ReopenExam
        \/ TimePasses \/ ExtraTime \/ GiveMakeup \/ MakeupTimePasses
        \/ Start \/ Submit \/ ReopenAttempt \/ Release

\* Once grades are out, nobody may still start or answer the exam.
NobodyAnswersAfterRelease == released => MyPhase \notin {"upcoming", "open"}
====
