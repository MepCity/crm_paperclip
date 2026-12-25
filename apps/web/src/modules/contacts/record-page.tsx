"use client";

import { recordPage } from "../module-record-detail";
import { ContactRecordScreen } from "./contact-record-screen";
import { contactsScreenDefinition } from "./definition";

export const ContactRecordPage = recordPage(ContactRecordScreen, contactsScreenDefinition);
