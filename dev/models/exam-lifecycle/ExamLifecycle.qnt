// One EXAM (type EXAM), scheduled and timed, seen by one student who may get a makeup.
// Quint port of ExamLifecycle.tla, kept action for action so the two can be compared.
// Mirrors src/services/exam-state.ts and the transitions in src/db/services/exam.service.ts.
module ExamLifecycle {
  type Status = Draft | Scheduled | Ongoing | Completed
  type Clock = Before | During | After
  type Phase = PDraft | PUpcoming | POpen | PClosed
  type Attempt = NoAttempt | Answering | Handed

  var status: Status
  var clock: Clock
  var makeup: bool
  var mclock: Clock
  var released: bool
  var attempt: Attempt

  // examPhase()
  pure def phase(st: Status, cl: Clock): Phase = match st {
    | Draft => PDraft
    | Completed => PClosed
    | Scheduled => match cl { | Before => PUpcoming | During => POpen | After => PClosed }
    | Ongoing => match cl { | After => PClosed | _ => POpen }
  }

  pure def tick(cl: Clock): Clock = match cl { | Before => During | _ => After }

  val classPhase = phase(status, clock)
  // personalTiming(): a makeup date turns a visible exam into Scheduled on the student's own clock.
  def pstatus(st: Status): Status = if (makeup and st != Draft) Scheduled else st
  val pclock = if (makeup) mclock else clock
  val myPhase = phase(pstatus(status), pclock)

  action init = all {
    status' = Draft, clock' = Before, makeup' = false, mclock' = Before,
    released' = false, attempt' = NoAttempt,
  }

  // Each step changes the exam, the clocks, or the student: the rest stays.
  action examStep(st: Status, at: Attempt): bool = all {
    status' = st, attempt' = at,
    clock' = clock, makeup' = makeup, mclock' = mclock, released' = released,
  }
  action studentStep(at: Attempt): bool = examStep(status, at)

  action publish = all { status == Draft, examStep(Scheduled, attempt) }
  action startByHand = all { status == Scheduled, examStep(Ongoing, attempt) }
  // close(), or update with status Completed: closeOpenAttempts spares a student whose own window is open.
  action closeExam = all {
    status.in(Set(Scheduled, Ongoing)),
    val spared = Set(POpen, PUpcoming).contains(phase(pstatus(Completed), pclock))
    examStep(Completed, if (attempt == Answering and not(spared)) Handed else attempt),
  }
  // update with status Ongoing; refuseReopeningReleased keeps a released exam closed.
  action reopenExam = all {
    status == Completed,
    not(released) or phase(Ongoing, clock) == PClosed,
    examStep(Ongoing, attempt),
  }
  action timePasses = all {
    status != Draft, clock != After,
    clock' = tick(clock),
    status' = status, makeup' = makeup, mclock' = mclock, released' = released, attempt' = attempt,
  }
  // update with extraTime: the class window ends later, unless that reopens a released exam.
  action extraTime = all {
    clock == After,
    not(released) or not(Set(PUpcoming, POpen).contains(phase(status, During))),
    clock' = During,
    status' = status, makeup' = makeup, mclock' = mclock, released' = released, attempt' = attempt,
  }
  // examException.upsert: refused once grades are released.
  action giveMakeup = all {
    not(makeup), not(released),
    makeup' = true, mclock' = Before,
    status' = status, clock' = clock, released' = released, attempt' = attempt,
  }
  action makeupTimePasses = all {
    makeup, mclock != After,
    mclock' = tick(mclock),
    status' = status, clock' = clock, makeup' = makeup, released' = released, attempt' = attempt,
  }
  action start = all { myPhase == POpen, attempt == NoAttempt, studentStep(Answering) }
  action submit = all { myPhase == POpen, attempt == Answering, studentStep(Handed) }
  // response.update with acceptingSubmissions: true, allowed while the personal window is open.
  action reopenAttempt = all { Set(POpen, PUpcoming).contains(myPhase), attempt == Handed, studentStep(Answering) }
  // releaseGrades(): the class phase is closed and no makeup window is upcoming or open.
  action release = all {
    not(released), classPhase == PClosed,
    not(makeup and Set(PUpcoming, POpen).contains(myPhase)),
    released' = true,
    status' = status, clock' = clock, makeup' = makeup, mclock' = mclock, attempt' = attempt,
  }

  action step = any {
    publish, startByHand, closeExam, reopenExam, timePasses, extraTime,
    giveMakeup, makeupTimePasses, start, submit, reopenAttempt, release,
  }

  // Once grades are out, nobody may still start or answer the exam.
  val nobodyAnswersAfterRelease = released implies not(Set(PUpcoming, POpen).contains(myPhase))
}
