// Turns the variables and action names of the TLA+ that `quint compile` writes into those of ExamLifecycle.tla, so both models share one set of views.
const tagOf = (variant) => Object.keys(variant)[0];
const status = {
	Draft: "DRAFT",
	Scheduled: "SCHEDULED",
	Ongoing: "ONGOING",
	Completed: "COMPLETED",
};
const attempt = { NoAttempt: "none", Answering: "open", Handed: "closed" };
const clock = (c) => tagOf(c).toLowerCase();

export const fromQuint = (v) => ({
	status: status[tagOf(v.status)],
	clock: clock(v.clock),
	makeup: v.makeup,
	mclock: clock(v.mclock),
	released: v.released,
	attempt: attempt[tagOf(v.attempt)],
});

export const actionFromQuint = (a) => a.charAt(0).toUpperCase() + a.slice(1);
