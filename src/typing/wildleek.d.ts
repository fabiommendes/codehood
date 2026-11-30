/// `wildleek` ships no types. Its CommonJS export is this function, which a
/// dynamic `import()` hands back as `default`.
declare module "wildleek" {
	/// Whether `password` is one of the 10,000 most common leaked passwords.
	export default function passwordInTheWild(password: string): Promise<boolean>;
}
