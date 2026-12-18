# FluentCRM Pro test pass (fluentcrm-5mj)

Run on 2026-12-18 against the Pro lab (FluentCRM 3.3.5 + FluentCampaign Pro 3.3.5, Docker on the laptop behind a Cloudflare Tunnel, no licence). Every operation the node marks "Requires FluentCRM Pro." (129) was run once through a local n8n 2.50.6 with the package built from `main` after 0.6.2 plus the fix in fluentcrm-3c7. Node version 1 for all cases, with version 2 spot checks on Get Many and Get. Records made for the test were throwaways; lab fixtures were kept.

Result: 114 passed. 15 reached FluentCRM and got the answer the lab's state calls for (listed below), so the request routing is confirmed but the happy path wasn't possible on the lab. One bug was found and fixed: Sequence Email Get, Create and Update sent no `with[]`, which FluentCRM Pro needs (500 otherwise), fixed in fluentcrm-3c7.

## Answered by FluentCRM, not a pass

| Operation | Why |
|---|---|
| `automation.syncNewSteps` | Publish the automation before syncing new steps (lab automation 1 kept as a draft) |
| `campaign.getProducts` | known quirk: 500 when WooCommerce is not installed |
| `campaign.resendUnopenedEmails` | lab state: no unopened emails |
| `message.resend` | fake Twilio credentials: provider rejects the send |
| `message.sendSms` | fake Twilio credentials: provider rejects the send |
| `message.sendWhatsApp` | WhatsApp channel is off on the lab (403 until a channel is on) |
| `messageCampaign.pause` | state rule: only a Working campaign can pause |
| `messageCampaign.resume` | state rule: only a Paused campaign can resume |
| `messageTemplate.sync` | WhatsApp channel is off on the lab |
| `messageTemplate.validate` | WhatsApp channel is off on the lab |
| `messageThread.create` | lab state: that number already has a thread |
| `messageThread.send` | fake Twilio credentials: provider rejects the send |
| `sequence.reapply` | lab state: no finished contacts to re-apply |
| `setting.activateLicense` | fake key test-key-000, vendor server says License not found (no real key used, to keep the seat free) |
| `setting.deactivateLicense` | no licence on the lab, vendor server says license_key, site_url and item_id are required |

## Passed

| Operation | Note |
|---|---|
| `campaign.getLatestPosts` |  |
| `campaign.getPostTaxonomies` |  |
| `campaign.resendEmails` |  |
| `campaign.resendFailedEmails` |  |
| `campaign.tagRecipients` |  |
| `contact.export` |  |
| `dynamicSegment.create` |  |
| `dynamicSegment.delete` |  |
| `dynamicSegment.duplicate` |  |
| `dynamicSegment.estimate` |  |
| `dynamicSegment.getAll` |  |
| `dynamicSegment.getConditionFields` |  |
| `dynamicSegment.getContacts` |  |
| `dynamicSegment.getStats` |  |
| `dynamicSegment.update` |  |
| `message.deleteMany` |  |
| `message.getAll` |  |
| `message.getConsent` |  |
| `message.getContactMessages` |  |
| `message.getContactStats` |  |
| `message.getMigrationStatus` |  |
| `message.getWhatsAppMessages` |  |
| `message.getWhatsAppSession` |  |
| `message.getWhatsAppStats` |  |
| `message.migrate` |  |
| `message.updateConsent` |  |
| `messageCampaign.activateAudience` |  |
| `messageCampaign.addLabels` |  |
| `messageCampaign.clearAudience` |  |
| `messageCampaign.create` |  |
| `messageCampaign.delete` |  |
| `messageCampaign.deleteMany` |  |
| `messageCampaign.duplicate` |  |
| `messageCampaign.estimateContacts` |  |
| `messageCampaign.get` |  |
| `messageCampaign.getAll` |  |
| `messageCampaign.getAudience` |  |
| `messageCampaign.getAudienceRecipients` |  |
| `messageCampaign.getEstimatedCount` |  |
| `messageCampaign.getProcessingStat` |  |
| `messageCampaign.getRecipients` |  |
| `messageCampaign.getStatus` |  |
| `messageCampaign.pasteAudience` |  |
| `messageCampaign.processAudience` |  |
| `messageCampaign.schedule` |  |
| `messageCampaign.tagRecipients` |  |
| `messageCampaign.unschedule` |  |
| `messageCampaign.update` |  |
| `messageCampaign.updateLabels` |  |
| `messageCampaign.uploadAudience` |  |
| `messageTemplate.create` |  |
| `messageTemplate.delete` |  |
| `messageTemplate.getAll` |  |
| `messageThread.findRecipients` |  |
| `messageThread.getAll` |  |
| `messageThread.getMessages` |  |
| `messageThread.linkContact` |  |
| `messageThread.markSeen` |  |
| `messageThread.updateConsent` |  |
| `recurringCampaign.addLabels` |  |
| `recurringCampaign.changeEmailStatus` |  |
| `recurringCampaign.changeStatus` |  |
| `recurringCampaign.create` |  |
| `recurringCampaign.delete` |  |
| `recurringCampaign.duplicate` |  |
| `recurringCampaign.get` |  |
| `recurringCampaign.getAll` |  |
| `recurringCampaign.getEmail` |  |
| `recurringCampaign.getEmails` |  |
| `recurringCampaign.updateEmail` |  |
| `recurringCampaign.updateEmailContent` |  |
| `recurringCampaign.updateLabels` |  |
| `recurringCampaign.updateSettings` |  |
| `report.getCampaignCalendar` |  |
| `report.getCommerceOverview` |  |
| `report.getCommerceReport` |  |
| `report.getMessagingPerformance` |  |
| `report.getMessagingStats` |  |
| `report.getTopCampaigns` |  |
| `report.getTopProducts` | crm provider: 0 products; v1 and v2 |
| `sequence.addContacts` |  |
| `sequence.create` |  |
| `sequence.delete` |  |
| `sequence.deleteMany` |  |
| `sequence.duplicate` |  |
| `sequence.get` |  |
| `sequence.getAll` |  |
| `sequence.getContacts` |  |
| `sequence.getForContact` |  |
| `sequence.removeContacts` |  |
| `sequence.update` |  |
| `sequenceEmail.create` | after fix (500 before, fluentcrm-3c7 |
| `sequenceEmail.delete` |  |
| `sequenceEmail.duplicate` |  |
| `sequenceEmail.get` | after fix (500 before, fluentcrm-3c7 |
| `sequenceEmail.getAll` |  |
| `sequenceEmail.save` |  |
| `sequenceEmail.update` | after fix (500 before, fluentcrm-3c7 |
| `sequenceEmail.updateDelay` |  |
| `setting.addManager` |  |
| `setting.disableSms` |  |
| `setting.getLicense` |  |
| `setting.getManagers` |  |
| `setting.getSmsSettings` |  |
| `setting.getWhatsAppSettings` |  |
| `setting.removeManager` |  |
| `setting.updateManager` |  |
| `setting.updateSmsSettings` |  |
| `setting.updateWhatsAppSettings` |  |
| `smartLink.activate` |  |
| `smartLink.create` |  |
| `smartLink.delete` |  |
| `smartLink.getAll` |  |
| `smartLink.update` |  |

## Lab changes

- SMS channel was switched off by the saved settings cases and switched back on (fake Twilio credentials, as before).
- New records left on the lab: recurring campaign 20 "5mj recurring check", SMS campaign 11 (one-time audience of 3 fictional +1555 numbers, activated), email campaign 17 "Lab resend test 2026-12-18" (sent to the 5 lab contacts at example.com), sequence 14 "Lab drip to delete".
- Sequence 10, its emails, SMS campaigns 8 to 10 and SMS template 4 were made by this run and deleted by its delete cases.
