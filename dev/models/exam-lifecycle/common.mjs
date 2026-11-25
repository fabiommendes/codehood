export const exam = (v) => {
	const s = v.status;
	if (s === "DRAFT") return "Rascunho";
	if (s === "ARCHIVED")
		return v.released ? "Arquivada, notas liberadas" : "Arquivada";
	let p;
	if (s === "COMPLETED" || v.clock === "after") p = "Encerrada";
	else if (s === "SCHEDULED" && v.clock === "before") p = "Agendada";
	else p = "Aberta";
	return v.released ? `${p}, notas liberadas` : p;
};
export const makeup = (v) =>
	!v.makeup
		? "Sem segunda chamada"
		: {
				before: "Segunda chamada marcada",
				during: "Segunda chamada aberta",
				after: "Segunda chamada encerrada",
			}[v.mclock];
export const hidden = (s) => s === "DRAFT" || s === "ARCHIVED";
export const phase = (st, cl) =>
	st === "DRAFT"
		? "draft"
		: st === "ARCHIVED"
			? "archived"
			: st === "COMPLETED"
				? "closed"
				: st === "SCHEDULED" && cl === "before"
					? "upcoming"
					: cl === "after"
						? "closed"
						: "open";
export const student = (v) => {
	const st = v.makeup && !hidden(v.status) ? "SCHEDULED" : v.status;
	const p = phase(st, v.makeup ? v.mclock : v.clock);
	if (p === "draft" || p === "archived" || p === "upcoming")
		return "Ainda não pode abrir";
	if (p === "closed")
		return v.attempt === "none"
			? "Faltou"
			: v.released
				? "Vê a nota"
				: "Entregou";
	if (v.attempt === "none") return "Pode começar";
	if (v.attempt === "open") return "Respondendo";
	return v.released ? "Vê a nota" : "Entregou";
};
export const labels = {
	Publish: "o professor publica",
	StartByHand: "o professor inicia à mão",
	CloseExam: "o professor encerra",
	ReopenExam: "o professor volta o status para ONGOING",
	TimePasses: "o relógio avança",
	ExtraTime: "o professor dá tempo extra à turma",
	GiveMakeup: "o professor marca segunda chamada",
	MakeupTimePasses: "o relógio da segunda chamada avança",
	Start: "o aluno começa",
	Submit: "o aluno entrega",
	ReopenAttempt: "o professor reabre a tentativa",
	Release: "o professor libera as notas",
};
