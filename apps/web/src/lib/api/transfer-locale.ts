import type { OrgContext, TransferLocale } from "@crm/core";
import { defaultLanguage } from "@crm/core/default-language";
import type { FieldDefinition, PicklistOption } from "@crm/core/records";
import { fixtureCustomizationPort } from "@crm/core/records/fixture/metadata-projection";
import { openModules } from "@crm/core/records/made";
import { isMadeModule } from "@crm/core/records/made-modules";
import type { NameTranslations } from "@crm/core/translations/model";
import { english, type MessageKey, translator, turkish } from "@/i18n/catalogs";
import { renamedModules } from "@/i18n/module-names";
import {
  addressPartLabel,
  isActivityContact,
  optionTexts,
  shownModuleNames,
  translatedField,
} from "@/i18n/name-translations";
import { resolveLanguage, type UiLanguage } from "@/i18n/resolve-language";
import { readSavedLanguage } from "@/server/personal-settings/language";
import { shownTranslations } from "@/server/translations/names";

const englishFields = english.metadata.fields as Record<string, string>;
const turkishFields = turkish.metadata.fields as Record<string, string>;

/** Label of a built-in field in one language; custom or renamed fields keep their own label. */
function builtInLabel(language: UiLanguage, module: string, field: FieldDefinition): string {
  if (language === "en") return field.label;
  if (field.custom) return addressPartLabel(field, language) ?? field.label;
  if (isActivityContact(module, field)) return turkish.metadata.fields.Activity_Contact_Name;
  const byName = englishFields[field.apiName];
  const direct = turkishFields[field.apiName];
  if (byName === field.label && direct) return direct;
  const key = Object.entries(englishFields).find(([, value]) => value === field.label)?.[0];
  return (key && turkishFields[key]) || field.label;
}

/** Address parts by their short names keep "Fatura Adresi"; the reference writes "Faturalama Adresi". */
function referenceWording(label: string): string[] {
  return label.startsWith("Fatura Adresi")
    ? [label.replace("Fatura Adresi", "Faturalama Adresi")]
    : [];
}

/**
 * Header wording that differs from our catalogue, by module: other names the reference's files
 * use. The meeting host is "Sahibi"; files exported here earlier say "Düzenleyen", which is also
 * the last editor, so a file carrying both maps the host once, to the first column.
 */
const moduleAliases: Record<string, Record<string, string[]>> = {
  Deals: { Deal_Name: ["Fırsat Adı"] },
  Tasks: {
    Owner: ["Görev Sahibi"],
    Who_Id: ["İrtibat Adı", "İrtibat"],
    What_Id: ["İlgilisi", "İlgili"],
  },
  Events: {
    Owner: ["Sahibi", "Toplantı Sahibi", "Düzenleyen"],
    Event_Title: ["Başlık", "Toplantı Başlığı"],
    Venue: ["Konum"],
    Who_Id: ["İrtibat Adı", "İrtibat"],
    What_Id: ["İlgilisi", "İlgili"],
    Start_DateTime: ["Başlangıç"],
    End_DateTime: ["Bitiş"],
    All_day: ["Tüm gün"],
    Meeting_Venue__s: ["Toplantı Yeri"],
    Meeting_Provider__s: ["Sağlayıcı"],
    Remind_Participants: ["Katılımcı Hatırlatması"],
  },
  Calls: {
    Subject: ["Konu"],
    Who_Id: ["İrtibat Adı", "İrtibat"],
    What_Id: ["İlgilisi", "İlgili"],
    Call_Start_Time: ["Arama Saati"],
    Call_Agenda: ["Arama Ajandası"],
    Voice_Recording__s: ["Ses Kaydetme"],
    Outgoing_Call_Status: ["Giden Arama Durumu"],
  },
  Solutions: {
    Owner: ["Kayıt Sahibi", "Çözüm Sahibi"],
    Solution_Title: ["Çözüm Başlığı", "Başlık"],
    Status: ["Durum"],
    Product_Name: ["Ürün Adı", "Ürün"],
    Question: ["Soru"],
    Answer: ["Cevap", "Yanıt"],
    Published: ["Yayınlandı"],
  },
  Cases: {
    Owner: ["Kayıt Sahibi", "Servis Dosyası Sahibi", "Servis Dosyası Kayıt Sahibi"],
    Subject: ["Konu"],
    Status: ["Durum"],
    Priority: ["Öncelik"],
    Type: ["Tip", "Tür"],
    Case_Origin: ["Servis Dosyası Kaynağı", "Kaynak"],
    Case_Reason: ["Servis Dosyası Nedeni", "Neden"],
    Product_Name: ["Ürün Adı", "Ürün"],
    Related_To: ["İlgilisi", "İlgili"],
    Reported_By: ["Bildiren"],
    Account_Name: ["Firma Adı", "Firma"],
    Contact_Name: ["Kişi Adı", "İrtibat Adı"],
    Deal_Name: ["Satış Fırsatı Adı", "Fırsat Adı"],
    Internal_Comments: ["İç Yorumlar"],
    Solution: ["Çözüm"],
    Description: ["Açıklama"],
  },
};

/** Turkish names these fields had in files exported here earlier, by English label. */
const formerLabels: Readonly<Record<string, string>> = {
  "Account Type": "Firma Türü",
  Adjustment: "Düzeltme",
  "Assistant Phone": "Asistanın Telefonu",
  "Asst Phone": "Asistanın Telefonu",
  "Call Agenda": "Arama Gündemi",
  "Call Start Time": "Arama Saati",
  "Call Type": "Arama Tipi",
  Carrier: "Taşıyıcı",
  "Closed Time": "Kapanma Zamanı",
  "Connected To": "Bağlı Olduğu",
  "Contact Name": "Kişi Adı",
  "Created Time": "Oluşturulma Zamanı",
  Employees: "Çalışanlar",
  "Excise Duty": "Tüketim Vergisi",
  "Invoice Owner": "Fatura Sahibi",
  "Last Activity Time": "Son Aktivite Zamanı",
  "Modified By": "Değiştiren",
  "Modified Time": "Değiştirilme Zamanı",
  "Parent Campaign": "Üst Kampanya",
  "Product Owner": "Ürün Sahibi",
  "Purchase Order": "Satın Alma Siparişi",
  "Qty Ordered": "Sipariş Edilen Miktar",
  "Quantity in Demand": "Talep Edilen Miktar",
  "Quote Owner": "Teklif Sahibi",
  "Reorder Level": "Yeniden Sipariş Düzeyi",
  "Sales End Date": "Satış Bitiş Tarihi",
  "Sales Order": "Satış Siparişi",
  "Sales Start Date": "Satış Başlangıç Tarihi",
  "Send Notification Email": "Bildirim E-postası Gönder",
  "Solution Owner": "Çözüm Sahibi",
  "Support Start Date": "Destek Başlangıç Tarihi",
  Taxable: "Vergilendirilebilir",
  Team: "Ekip",
  "Ticker Symbol": "Borsa Sembolü",
  "Unit Price": "Birim Fiyat",
  "Unsubscribed Mode": "Abonelikten Çıkma Biçimi",
  "Unsubscribed Time": "Abonelikten Çıkma Zamanı",
  "Valid Until": "Geçerlilik Tarihi",
};

const person = {
  First_Name: ["Ad", "Adı", "Given Name", "Forename"],
  Last_Name: ["Soyad", "Soyadı", "Soy İsim", "Surname", "Family Name"],
  Mobile: ["Cep", "Cep Telefonu", "GSM", "Mobile Phone", "Cell", "Cell Phone"],
};
const company = ["Firma", "Şirket", "Firma Adı", "Company", "Company Name"];
const website = ["Web Sitesi", "Website", "Web Site"];
/** "İlçe" is what the reference CRM writes for "State"; a column "İl" comes first. */
const address = {
  City: ["Şehir", "City", "Town"],
  State: ["İl", "Eyalet", "State", "Province", "İlçe"],
  Country: ["Ülke", "Country"],
  Zip_Code: ["Posta Kodu", "Zip Code", "Postal Code", "Zip", "Postcode"],
};

/**
 * Column names people write by hand. Contacts and accounts have two addresses each, so a plain
 * "City" could mean either and is left to the person.
 */
const synonyms: Record<string, Record<string, string[]>> = {
  Leads: { ...person, ...address, Company: company, Website: website },
  Contacts: { ...person, Account_Name: company },
  Accounts: { Account_Name: company, Website: website },
  Vendors: { ...address, Website: website },
};

/**
 * With `translations`, headers carry the organization's own words. A file is understood with
 * either wording, and its values stay the original ones, so it can always be imported again.
 */
export function createTransferLocale(
  language: UiLanguage,
  translations: NameTranslations | null = null,
): TransferLocale {
  const t = translator(language);
  /** Two columns with one header could not be told apart when the file comes back. */
  const shared = (module: string, text: string) =>
    Object.values(translations?.fields[module] ?? {}).filter((entry) => entry[1] === text).length >
    1;
  const ownLabel = (module: string, field: FieldDefinition) => {
    const text = translatedField(translations, module, field);
    return text === undefined || shared(module, text) ? undefined : text;
  };
  const texts = new Map<string, ReturnType<typeof optionTexts>>();
  const optionText = (
    wording: UiLanguage,
    module: string,
    field: FieldDefinition,
    option: PicklistOption,
  ) => {
    const key = `${wording}:${module}:${field.apiName}`;
    if (!texts.has(key))
      texts.set(key, optionTexts(translations, wording, module, field.apiName, field.globalSet));
    return texts.get(key)?.(option);
  };
  return {
    language,
    fieldLabel: (module, field) => ownLabel(module, field) ?? builtInLabel(language, module, field),
    moduleLabel: (module) => t(`metadata.modules.${module}.plural` as MessageKey),
    fieldSynonyms: (module, field) =>
      ("custom" in field && field.custom ? undefined : synonyms[module]?.[field.apiName]) ?? [],
    fieldAliases: (module, field) => {
      const turkishLabel = builtInLabel("tr", module, field);
      const translated = ownLabel(module, field);
      const own = translated === undefined ? [] : [translated];
      if (field.custom) return field.addressPart ? [...own, turkishLabel] : own;
      const aliases = [...own, turkishLabel, ...referenceWording(turkishLabel)];
      const scalar: Record<string, string[]> = {
        Employees: ["Çalışan Sayısı"],
        Ticker_Symbol: ["İMKB Kodu", "Hisse Senedi Sembolü"],
        SIC_Code: ["NACE Kodu"],
        Created_Time: ["Oluşturma Zamanı"],
        Modified_Time: ["Düzenleme Tarihi", "Değiştirme Zamanı"],
      };
      aliases.push(...(scalar[field.apiName] ?? []));
      if (["Quotes", "Sales_Orders", "Purchase_Orders", "Invoices"].includes(module)) {
        if (field.apiName === "Product_Name")
          aliases.push(
            english.metadata.fields.Product_Code,
            turkish.metadata.fields.Product_Code,
            english.records.transfer.lineProduct,
            turkish.records.transfer.lineProduct,
          );
        if (field.apiName === "List_Price")
          aliases.push(t("records.transfer.lineListPrice"), turkish.records.transfer.lineListPrice);
        if (field.apiName === "Discount")
          aliases.push(
            english.records.transfer.lineDiscountAmount,
            turkish.records.transfer.lineDiscountAmount,
          );
        if (field.apiName === "Price_Book_Name")
          aliases.push(
            english.records.transfer.linePriceBook,
            turkish.records.transfer.linePriceBook,
          );
      }
      const former = formerLabels[field.label];
      if (former) aliases.push(former);
      const formerWording = turkishLabel
        .replace(/^Faturalama Adresi/, "Fatura Adresi")
        .replace(/^(İletişim|Teslimat) Adresi/, "Gönderim Adresi")
        .replace(/ Resmi$/, " Resim");
      if (formerWording !== turkishLabel) aliases.push(formerWording);
      aliases.push(...(moduleAliases[module]?.[field.apiName] ?? []));
      const address = /^(Billing|Shipping|Mailing|Other)_(.+)$/.exec(field.apiName);
      const part = address?.[2] ?? field.apiName;
      const prefixes: Record<string, string[]> = {
        Billing: ["Fatura Adresi", "Faturalama Adresi", "Fatura"],
        Shipping: ["Gönderim Adresi", "Sevkiyat Adresi"],
        Mailing: ["Posta Adresi"],
        Other: ["Diğer Adres"],
      };
      const parts: Record<string, string[]> = {
        Street: ["Açık Adres", "Sokak", "Sokak Adresi"],
        City: ["Şehir"],
        State: ["Eyalet / İl", "İl"],
        Code: ["Posta Kodu"],
        Zip: ["Posta Kodu"],
        Zip_Code: ["Posta Kodu"],
        Country: ["Ülke / Bölge", "Ülke"],
      };
      for (const prefix of address ? (prefixes[address[1] ?? ""] ?? []) : ["Adres"])
        for (const suffix of parts[part] ?? []) aliases.push(`${prefix} - ${suffix}`);
      return aliases;
    },
    // A file may be written in Turkish whatever the interface shows, as with the column names.
    optionLabels: (module, field, option) =>
      [...new Set([language, "tr"] as const)].flatMap(
        (wording) => optionText(wording, module, field, option) ?? [],
      ),
    optionLabel: (module, field, option) => optionText(language, module, field, option),
    lineIdLabel: t("records.transfer.lineId"),
    lineIdAliases: [turkish.records.transfer.lineId],
    refusedReasons: [
      english.records.transfer.refusedReason,
      turkish.records.transfer.refusedReason,
    ],
    parentIdAliases: [turkish.records.transfer.parentId],
    recordIdLabel: t("records.transfer.recordId" as MessageKey),
    idColumnLabel: (label) => `${label} ${t("records.transfer.idSuffix" as MessageKey)}`,
  };
}

/** Uses the signed-in user's saved interface language; the default one when it cannot be read. */
export async function transferLocale(ctx: OrgContext): Promise<TransferLocale> {
  let language: UiLanguage;
  try {
    language = resolveLanguage(await readSavedLanguage(ctx.userId));
  } catch {
    language = defaultLanguage();
  }
  const translations = await shownTranslations(ctx, language);
  const locale = createTransferLocale(language, translations);
  await openModules(ctx);
  const names = renamedModules(fixtureCustomizationPort().moduleNames(ctx.orgId));
  const own = shownModuleNames(names, translations);
  return {
    ...locale,
    // Only the organization can name a module it made.
    moduleLabel: (module) =>
      (isMadeModule(module) && own?.[module]?.plural) || (locale.moduleLabel?.(module) ?? module),
  };
}
