import { useEffect, useRef, useState } from 'react'
import { useWatch } from 'react-hook-form'

import { listPortalInstitutionsMissingStreet } from '../../lib/portalInstitutionFields.js'
import {
  LOOKUP_DEBOUNCE_MS,
  LOOKUP_HINTS,
  institutionLookupKey,
  institutionLookupPatch,
  postalLookupKey,
  postalStillEmpty,
  requestPortalAddressLookup,
  streetStillEmpty,
} from './portalAddressLookup.js'

function snapshotForm(watch) {
  return {
    currentOccupation: watch('currentOccupation'),
    employerName: watch('employerName'),
    employerStreet: watch('employerStreet'),
    employerCity: watch('employerCity'),
    employerState: watch('employerState'),
    employerStateDoesNotApply: watch('employerStateDoesNotApply'),
    employerCountry: watch('employerCountry'),
    employerZip: watch('employerZip'),
    studentInstitutionName: watch('studentInstitutionName'),
    studentInstitutionStreet: watch('studentInstitutionStreet'),
    studentInstitutionCity: watch('studentInstitutionCity'),
    addressCountry: watch('addressCountry'),
    workedAnotherJobLast5Years: watch('workedAnotherJobLast5Years'),
    previousEmployments: watch('previousEmployments'),
    hasEducation: watch('hasEducation'),
    educationRecords: watch('educationRecords'),
    addressStreet: watch('addressStreet'),
    addressStreet2: watch('addressStreet2'),
    addressCity: watch('addressCity'),
    addressState: watch('addressState'),
    addressZip: watch('addressZip'),
    mailingAddressSame: watch('mailingAddressSame'),
    mailingStreet: watch('mailingStreet'),
    mailingStreet2: watch('mailingStreet2'),
    mailingCity: watch('mailingCity'),
    mailingState: watch('mailingState'),
    mailingCountry: watch('mailingCountry'),
    mailingZip: watch('mailingZip'),
  }
}

/**
 * While the applicant fills the questionnaire, look up empty institution
 * streets and applicant postal codes. A university name is enough to search;
 * the city is filled from the result when that field is still empty.
 * Typing is never blocked, and a street the applicant typed is left as-is.
 */
export function usePortalAddressLookups({ control, getValues, setValue }) {
  const watched = useWatch({ control })
  const [hints, setHints] = useState({})
  const seenRef = useRef(new Set())
  const timersRef = useRef(new Map())
  const writtenStreetRef = useRef(new Map())

  useEffect(() => {
    const form = snapshotForm((name) => (watched && name in watched ? watched[name] : getValues(name)))
    const jobs = []

    for (const institution of listPortalInstitutionsMissingStreet(form)) {
      jobs.push({
        field: institution.streetPath,
        key: institutionLookupKey(institution),
        kind: 'institution',
        cityPath: institution.cityPath,
        zipPath: institution.zipPath,
        zipNaPath: institution.zipNaPath,
        body: {
          kind: 'institution',
          name: institution.name,
          city: institution.city,
          state: institution.state,
          country: institution.country,
        },
      })
    }

    const homeStreet = [form.addressStreet, form.addressStreet2].map((part) => String(part || '').trim()).filter(Boolean).join(', ')
    if (homeStreet && String(form.addressCity || '').trim() && postalStillEmpty(form.addressZip)) {
      jobs.push({
        field: 'addressZip',
        key: postalLookupKey({
          field: 'addressZip',
          street: form.addressStreet,
          street2: form.addressStreet2,
          city: form.addressCity,
          state: form.addressState,
          country: form.addressCountry,
        }),
        kind: 'postal',
        body: {
          kind: 'postal',
          field: 'addressZip',
          street: form.addressStreet,
          street2: form.addressStreet2,
          city: form.addressCity,
          state: form.addressState,
          country: form.addressCountry,
        },
      })
    }

    if (String(form.mailingAddressSame || '').trim().toLowerCase() === 'no') {
      const mailingStreet = [form.mailingStreet, form.mailingStreet2].map((part) => String(part || '').trim()).filter(Boolean).join(', ')
      if (mailingStreet && String(form.mailingCity || '').trim() && postalStillEmpty(form.mailingZip)) {
        jobs.push({
          field: 'mailingZip',
          key: postalLookupKey({
            field: 'mailingZip',
            street: form.mailingStreet,
            street2: form.mailingStreet2,
            city: form.mailingCity,
            state: form.mailingState,
            country: form.mailingCountry,
          }),
          kind: 'postal',
          body: {
            kind: 'postal',
            field: 'mailingZip',
            street: form.mailingStreet,
            street2: form.mailingStreet2,
            city: form.mailingCity,
            state: form.mailingState,
            country: form.mailingCountry,
          },
        })
      }
    }

    const activeKeys = new Set(jobs.map((job) => `${job.field}|${job.key}`))
    for (const [timerKey, timer] of timersRef.current) {
      if (!activeKeys.has(timerKey)) {
        clearTimeout(timer)
        timersRef.current.delete(timerKey)
      }
    }

    for (const job of jobs) {
      const timerKey = `${job.field}|${job.key}`
      if (seenRef.current.has(timerKey) || timersRef.current.has(timerKey)) continue
      const timer = setTimeout(() => {
        timersRef.current.delete(timerKey)
        seenRef.current.add(timerKey)
        setHints((current) => ({
          ...current,
          [job.field]: job.kind === 'postal' ? LOOKUP_HINTS.postalSearching : LOOKUP_HINTS.institutionSearching,
        }))
        void requestPortalAddressLookup(job.body)
          .then((result) => {
            if (job.kind === 'institution') {
              const patch = institutionLookupPatch({
                currentStreet: getValues(job.field),
                currentCity: job.cityPath ? getValues(job.cityPath) : 'kept',
                currentPostal: job.zipPath ? getValues(job.zipPath) : 'kept',
                previousStreet: writtenStreetRef.current.get(job.field) || '',
                result,
              })
              if (!patch.street && !patch.city && !patch.postalCode) {
                if (streetStillEmpty(getValues(job.field))) {
                  setHints((current) => ({ ...current, [job.field]: LOOKUP_HINTS.institutionFailed }))
                }
                return
              }
              if (patch.street) {
                setValue(job.field, patch.street, { shouldDirty: true })
                writtenStreetRef.current.set(job.field, patch.street)
              }
              if (patch.city && job.cityPath) {
                seenRef.current.add(`${job.field}|${institutionLookupKey({
                  name: job.body.name,
                  city: patch.city,
                  state: job.body.state,
                  country: job.body.country,
                })}`)
                setValue(job.cityPath, patch.city, { shouldDirty: true })
              }
              if (patch.postalCode && job.zipPath) {
                setValue(job.zipPath, patch.postalCode, { shouldDirty: true })
                if (job.zipNaPath) setValue(job.zipNaPath, false, { shouldDirty: true })
              }
              setHints((current) => ({
                ...current,
                ...(patch.street || patch.city
                  ? { [job.field]: result.source === 'city' ? LOOKUP_HINTS.institutionCity : LOOKUP_HINTS.institutionFound }
                  : {}),
                ...(patch.postalCode && job.zipPath ? { [job.zipPath]: LOOKUP_HINTS.postalFound } : {}),
              }))
              return
            }
            const currentValue = getValues(job.field)
            if (!postalStillEmpty(currentValue)) return
            const postalCode = String(result.postalCode || '').trim()
            if (!postalCode) {
              setHints((current) => ({ ...current, [job.field]: LOOKUP_HINTS.postalFailed }))
              return
            }
            setValue(job.field, postalCode, { shouldDirty: true })
            setHints((current) => ({ ...current, [job.field]: LOOKUP_HINTS.postalFound }))
          })
          .catch(() => {
            const currentValue = getValues(job.field)
            if (job.kind === 'institution' ? !streetStillEmpty(currentValue) : !postalStillEmpty(currentValue)) return
            setHints((current) => ({
              ...current,
              [job.field]: job.kind === 'postal' ? LOOKUP_HINTS.postalFailed : LOOKUP_HINTS.institutionFailed,
            }))
          })
      }, LOOKUP_DEBOUNCE_MS)
      timersRef.current.set(timerKey, timer)
    }

    return undefined
  }, [watched, getValues, setValue])

  useEffect(() => () => {
    for (const timer of timersRef.current.values()) clearTimeout(timer)
    timersRef.current.clear()
  }, [])

  return hints
}
