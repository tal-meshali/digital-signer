// Persistence on Firestore (records) and Cloud Storage (PDF files).
//
//   forms/{formId}                         form record
//   forms/{formId}/submissions/{id}        submission record
//   gs://bucket/forms/{formId}/original.pdf
//   gs://bucket/forms/{formId}/submissions/{id}.pdf

import { FieldValue } from 'firebase-admin/firestore';

export function createFirebaseStore({ db, bucket }) {
  const forms = db.collection('forms');
  const originalFile = (id) => bucket.file(`forms/${id}/original.pdf`);
  const submissionFile = (id, sid) => bucket.file(`forms/${id}/submissions/${sid}.pdf`);
  const withId = (snap) => (snap.exists ? { id: snap.id, ...snap.data() } : null);

  return {
    async createForm(id, data, pdfBytes) {
      await originalFile(id).save(pdfBytes, { contentType: 'application/pdf', resumable: false });
      await forms.doc(id).set(data);
      return { id, ...data };
    },
    async getForm(id) {
      return withId(await forms.doc(id).get());
    },
    async listForms() {
      const snap = await forms.orderBy('createdAt', 'desc').limit(500).get();
      return snap.docs.map(withId);
    },
    async updateForm(id, patch) {
      await forms.doc(id).update(patch);
    },
    async deleteForm(id) {
      await db.recursiveDelete(forms.doc(id));
      await bucket.deleteFiles({ prefix: `forms/${id}/` });
    },
    async getFormPdf(id) {
      const [bytes] = await originalFile(id).download();
      return bytes;
    },
    async addSubmission(formId, sid, data, pdfBytes) {
      await submissionFile(formId, sid).save(pdfBytes, { contentType: 'application/pdf', resumable: false });
      const batch = db.batch();
      batch.set(forms.doc(formId).collection('submissions').doc(sid), data);
      batch.update(forms.doc(formId), {
        submissionCount: FieldValue.increment(1),
        lastSubmissionAt: data.createdAt,
      });
      await batch.commit();
    },
    async listSubmissions(formId) {
      const snap = await forms.doc(formId).collection('submissions').orderBy('createdAt', 'desc').limit(1000).get();
      return snap.docs.map(withId);
    },
    async getSubmission(formId, sid) {
      return withId(await forms.doc(formId).collection('submissions').doc(sid).get());
    },
    async updateSubmission(formId, sid, patch) {
      await forms.doc(formId).collection('submissions').doc(sid).update(patch);
    },
    async getSubmissionPdf(formId, sid) {
      const [bytes] = await submissionFile(formId, sid).download();
      return bytes;
    },
  };
}

/** In-memory store with the same interface, used by the unit tests. */
export function createMemoryStore() {
  const forms = new Map();
  const clone = (v) => structuredClone(v);
  return {
    async createForm(id, data, pdfBytes) {
      forms.set(id, { data: clone(data), pdf: Buffer.from(pdfBytes), submissions: new Map() });
      return { id, ...data };
    },
    async getForm(id) {
      const f = forms.get(id);
      return f ? { id, ...clone(f.data) } : null;
    },
    async listForms() {
      return [...forms].map(([id, f]) => ({ id, ...clone(f.data) })).sort((a, b) => b.createdAt - a.createdAt);
    },
    async updateForm(id, patch) {
      Object.assign(forms.get(id).data, clone(patch));
    },
    async deleteForm(id) {
      forms.delete(id);
    },
    async getFormPdf(id) {
      return forms.get(id).pdf;
    },
    async addSubmission(formId, sid, data, pdfBytes) {
      const f = forms.get(formId);
      f.submissions.set(sid, { data: clone(data), pdf: Buffer.from(pdfBytes) });
      f.data.submissionCount = (f.data.submissionCount || 0) + 1;
      f.data.lastSubmissionAt = data.createdAt;
    },
    async listSubmissions(formId) {
      return [...forms.get(formId).submissions].map(([id, s]) => ({ id, ...clone(s.data) })).sort((a, b) => b.createdAt - a.createdAt);
    },
    async getSubmission(formId, sid) {
      const s = forms.get(formId)?.submissions.get(sid);
      return s ? { id: sid, ...clone(s.data) } : null;
    },
    async updateSubmission(formId, sid, patch) {
      Object.assign(forms.get(formId).submissions.get(sid).data, clone(patch));
    },
    async getSubmissionPdf(formId, sid) {
      return forms.get(formId).submissions.get(sid).pdf;
    },
  };
}
