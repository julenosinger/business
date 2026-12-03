# International registration

Customers and suppliers select their legal jurisdiction and entity type. Settings → Company saves the organization's jurisdiction, optional identifiers, phone and mailing address. New contacts and employees start with the saved country. Existing records retain their own jurisdiction. Changing interface language, currency, network or wallet has no effect on this selection.

| Jurisdiction | Available identifiers |
| --- | --- |
| Brazil | CPF for individuals, numeric or alphanumeric CNPJ for entities |
| United States | EIN |
| United Kingdom | CRN, VAT, UTR |
| Portugal | NIF, NIPC |
| Germany | Steuernummer, VAT ID |
| France | SIREN, SIRET, VAT |
| Spain | NIF, VAT |
| Canada | Business Number |
| Mexico | RFC |
| Argentina | CUIT, CUIL |
| Chile | RUT |
| Colombia | NIT |
| India | PAN, GSTIN |
| Australia | ABN, ACN |
| Japan | Corporate Number |
| Singapore | UEN |
| United Arab Emirates | TRN, registration number |
| Other ISO jurisdictions | Tax ID, Business ID, registration number |

The selector covers 249 ISO 3166-1 codes using the maintained i18n-iso-countries registry and the browser's localized region names. All identifiers are optional. The national catalogue depends on entity type. Multiple types can be recorded. Where no maintained local validator exists, the user enters the value manually. Employees retain their existing internal personnel number. Registration adds optional country and telephone information without collecting personal tax numbers.

### Validation coverage

CPF and CNPJ use check digits. Brazil's CNPJ uses twelve alphanumeric positions, followed by two numeric check digits. The Receita Federal example is included in the tests. Numeric CNPJ lookup uses the existing BrasilAPI integration when the user requests it. Alphanumeric CNPJ supports manual entry. ViaCEP remains available for Brazilian mailing addresses. Lookup failure leaves manual registration available.

EIN, BN, SIREN/SIRET, ABN/ACN and the Japanese Corporate Number have structural checks. VAT identifiers and other variable registration schemes support manual entry. Format checks establish neither assignment nor current tax status. Phone metadata comes from libphonenumber-js. A supported national number or an explicit international number produces an E.164 companion value. The original text remains available. Territories without numbering metadata support manual entry. All mailing address components are optional. Address country can differ from legal jurisdiction.

### Compatibility and rollback

The existing document string remains the contact's primary identifier. New version-1 registration metadata stores jurisdiction, identifier types and original values. Deduplication compares identifiers across primary and additional values within jurisdiction, type, customer/supplier role and environment. Internal contact codes and employee numbers retain their existing semantics.

Legacy contacts are projected when opened and acquire versioned metadata on explicit save. The combination of explicit Brazilian address and matching validated CPF/CNPJ supports the Brazilian projection. Other histories remain unspecified. Opening a backup or changing the interface language does not bulk rewrite records. The browser storage key, backup envelope, record IDs, payroll, payment references and journals retain the existing formats.

For rollback, republish the previous validated Pages deployment and revert the release through a normal PR. Retain the current browser data. Older code only understands its original registration fields. Avoid editing international IDs with that older editor until forward compatibility is restored.

### Reference material

- [Jurisdiction-provided tax identification specifications, OECD](https://www.oecd.org/en/networks/global-forum-tax-transparency/resources/aeoi-implementation-portal/tax-identification-numbers.html)
- [Brazilian CNPJ check digits, Receita Federal](https://www.gov.br/receitafederal/pt-br/centrais-de-conteudo/publicacoes/documentos-tecnicos/cnpj)
- [EIN, IRS](https://www.irs.gov/forms-pubs/about-form-ss-4)
- [Company number, Companies House](https://find-and-update.company-information.service.gov.uk/company-lookup/search?forward=%2Fauth-code-requests%2Fcompany%2F%7BcompanyNumber%7D%2Fconfirm)
- [Business Number, Canada](https://www.canada.ca/en/government/system/digital-government/digital-government-innovations/enabling-interoperability/gc-enterprise-data-reference-standards/data-reference-standard-business-number.html)
- [SIREN and SIRET, INSEE](https://www.insee.fr/en/metadonnees/definition/c2047)
- [ABN and ACN, Australian Business Register](https://abr.business.gov.au/Help/Glossary)
- [Corporate Number, Japanese National Tax Agency](https://www.houjin-bangou.nta.go.jp/pc/setsumei/)
- [UEN, Singapore CPF Board](https://www.cpf.gov.sg/service/article/what-is-unique-entity-number-uen)
- [TRN, UAE Federal Tax Authority](https://www.tax.gov.ae/en/services/vat.registration.aspx)
- [Postal addressing, Universal Postal Union](https://www.upu.int/en/postal-solutions/programmes-services/addressing-solutions)
