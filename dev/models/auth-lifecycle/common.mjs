// Labels in Portuguese for the states and steps of both models, shared by the views.

const live = (v, s) => v.sess[s] === "fresh" || v.sess[s] === "aging";

// --- AuthLifecycle -----------------------------------------------------------

export const sessions = (v) => {
	if (v.user === "deleted") return "Conta apagada";
	const open = ["laptop", "phone"].filter((s) => live(v, s));
	if (open.length === 0) return "Sem sessão";
	if (open.some((s) => v.old[s])) return "Sessão de antes da senha nova";
	return open.length === 1 ? "Uma sessão" : "Duas sessões";
};

export const key = (v) => {
	if (v.user === "deleted") return "Conta apagada";
	if (v.key === "none") return "Sem chave";
	const issuer = {
		owner: "Chave criada pelo dono",
		login: "Chave do login pela API",
	}[v.issuer];
	return v.keyOld ? `${issuer}, de antes da senha nova` : issuer;
};

export const authLabels = {
	WebLogin: "o dono entra pelo formulário",
	ApiLogin: "o dono entra pela API",
	UseSession: "o navegador usa a sessão",
	UseExpiredSession: "o navegador tenta usar a sessão expirada",
	UseKey: "o CLI usa a chave",
	Wait: "passam 16 dias sem uso",
	Logout: "o dono sai neste navegador",
	LogoutEverywhere: "o dono sai de todos os navegadores",
	LogoutByKey: "o dono sai pelo CLI",
	ForceLogout: "um admin encerra as sessões",
	RevokeAllApiKeys: "o dono revoga todas as chaves",
	ForceRevokeApiKeys: "um admin revoga todas as chaves",
	CreateApiKey: "o dono cria uma chave",
	RevokeApiKey: "a chave é revogada",
	ChangePassword: "o dono troca a senha no perfil",
	ApiChangePassword: "o dono troca a senha pela API",
	ResetPassword: "um admin redefine a senha",
	ManageResetPassword: "a senha é redefinida pelo manage",
	DeleteUser: "a conta é apagada",
};

// --- InviteLifecycle ---------------------------------------------------------

const kinds = { PERSONAL: "Convite pessoal", CLASSROOM: "Convite de turma" };

export const invite = (v) => {
	if (v.inv === "none") return "Sem convite";
	if (v.inv === "revoked") return "Revogado";
	if (v.kind === "PERSONAL" && v.cap === "many")
		return v.expired ? "Pessoal sem limite, expirado" : "Pessoal sem limite";
	if (v.expired) return "Expirado";
	if (v.cap === "one" && v.redeemed.length > 0) return "Esgotado";
	return "Válido";
};

export const people = (v) => {
	if (v.inv === "none") return "Sem convite";
	if (v.inv === "revoked") return "Convite revogado";
	const who = [
		v.redeemed.includes("invitee") && "pelo convidado",
		v.redeemed.includes("stranger") && "por um estranho",
	].filter(Boolean);
	const name = kinds[v.kind];
	return who.length === 0
		? `${name}, ninguém usou`
		: `${name}, usado ${who.join(" e ")}`;
};

// Who used the link in a step: the one `to.redeemed` has and `from.redeemed` lacks.
export const redeemer = (from, to) =>
	to.redeemed.find((p) => !from.redeemed.includes(p)) === "invitee"
		? "o convidado usa o link"
		: "um estranho usa o link";

export const inviteLabels = {
	CreateInvite: "um admin ou professor cria o convite",
	AcceptInvite: "alguém cria a conta pelo link",
	JoinWithInvite: "um aluno entra na turma pelo link",
	InviteExpires: "o prazo vence",
	ExtendExpiry: "o criador estende o prazo",
	SetMaxUses: "o criador muda o limite de usos",
	RevokeInvite: "o criador revoga o convite",
};
