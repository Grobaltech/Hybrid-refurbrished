<script setup lang="ts">
import { ref } from 'vue'

type SmsOverview = {
  available_messages: number
  purchased_messages: number
  sent_messages: number
  currency?: string
}
type SmsTransaction = {
  id: string
  quantity: number
  amount?: number
  currency?: string
  reference?: string
  status: string
  created_at: string
}
type SmsLog = {
  id: string
  recipient: string
  message: string
  status: string
  created_at: string
}

const overview = ref<SmsOverview | null>(null)
const purchases = ref<SmsTransaction[]>([])
const messages = ref<SmsLog[]>([])
const loading = ref(false)
const activeTab = ref<'messages' | 'purchases'>('messages')
const integrationMessage = ref('The Grobaltech SMS Centre API has not yet been connected to this Hybrid deployment.')
const lastUpdated = ref('')

/**
 * Central SMS integration contract:
 * GET account overview -> { available_messages, purchased_messages, sent_messages }
 * GET purchase history -> SmsTransaction[]
 * GET message history -> SmsLog[]
 * POST send -> { recipient(s), message, idempotency_key }
 *
 * All calls must be made by a Supabase Edge Function using server-side
 * Grobaltech credentials. Never call the central API with a secret from
 * the browser. The exact routes/authentication are intentionally not guessed.
 */
async function refreshAccount() {
  // Deliberately do not call the legacy Africa's Talking function or infer
  // balances from local sms_messages. Await the official Grobaltech API contract.
  overview.value = null
  purchases.value = []
  messages.value = []
  lastUpdated.value = ''
}
function formatDate(value: string) {
  return new Date(value).toLocaleString()
}
function formatAmount(item: SmsTransaction) {
  if (item.amount == null) return '—'
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: item.currency || 'UGX', maximumFractionDigits: 0 }).format(item.amount)
}
</script>

<template>
  <section class="sms-page space-y-6">
    <header class="page-heading flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold">SMS Centre</h1>
        <p class="text-sm text-slate-500">Your shop's SMS account, credits and delivery activity.</p>
      </div>
      <button class="btn" :disabled="loading" @click="refreshAccount">↻ Refresh account</button>
    </header>

    <div class="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <strong>Central SMS connection pending</strong>
      <p class="mt-1">{{ integrationMessage }}</p>
      <p class="mt-1">Your account figures will appear here once Grobaltech provides the API endpoint and access credentials. No sample or locally calculated balances are shown.</p>
    </div>

    <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <article class="panel rounded-xl border p-5">
        <p class="text-sm text-slate-500">Available messages</p>
        <p class="mt-2 text-3xl font-bold">{{ overview ? overview.available_messages.toLocaleString() : '—' }}</p>
        <p class="mt-1 text-xs text-slate-500">Credits currently available to this shop</p>
      </article>
      <article class="panel rounded-xl border p-5">
        <p class="text-sm text-slate-500">Purchased messages</p>
        <p class="mt-2 text-3xl font-bold">{{ overview ? overview.purchased_messages.toLocaleString() : '—' }}</p>
        <p class="mt-1 text-xs text-slate-500">Total SMS credits purchased</p>
      </article>
      <article class="panel rounded-xl border p-5">
        <p class="text-sm text-slate-500">Messages sent</p>
        <p class="mt-2 text-3xl font-bold">{{ overview ? overview.sent_messages.toLocaleString() : '—' }}</p>
        <p class="mt-1 text-xs text-slate-500">Messages consumed by this shop</p>
      </article>
    </div>

    <div class="panel rounded-xl border p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-lg font-semibold">SMS account activity</h2>
          <p class="text-sm text-slate-500">Purchases and individual message delivery records from Grobaltech.</p>
        </div>
        <div class="flex gap-2">
          <button class="btn" :class="{ 'primary': activeTab === 'messages' }" @click="activeTab = 'messages'">Sending history</button>
          <button class="btn" :class="{ 'primary': activeTab === 'purchases' }" @click="activeTab = 'purchases'">Purchase history</button>
        </div>
      </div>

      <div v-if="activeTab === 'messages'" class="mt-4 overflow-x-auto">
        <table class="data-table w-full">
          <thead><tr><th>Date</th><th>Recipient</th><th>Message</th><th>Delivery status</th></tr></thead>
          <tbody>
            <tr v-for="item in messages" :key="item.id">
              <td>{{ formatDate(item.created_at) }}</td><td>{{ item.recipient }}</td><td>{{ item.message }}</td><td>{{ item.status }}</td>
            </tr>
            <tr v-if="!messages.length"><td colspan="4" class="py-8 text-center text-slate-500">Sending history will appear when the central API is connected.</td></tr>
          </tbody>
        </table>
      </div>

      <div v-else class="mt-4 overflow-x-auto">
        <table class="data-table w-full">
          <thead><tr><th>Date</th><th>Messages purchased</th><th>Amount</th><th>Reference</th><th>Status</th></tr></thead>
          <tbody>
            <tr v-for="item in purchases" :key="item.id">
              <td>{{ formatDate(item.created_at) }}</td><td>{{ item.quantity.toLocaleString() }}</td><td>{{ formatAmount(item) }}</td><td>{{ item.reference || '—' }}</td><td>{{ item.status }}</td>
            </tr>
            <tr v-if="!purchases.length"><td colspan="5" class="py-8 text-center text-slate-500">Purchase history will appear when the central API is connected.</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="panel rounded-xl border p-5">
      <h2 class="text-lg font-semibold">Send SMS</h2>
      <p class="mt-1 text-sm text-slate-500">Sending will be enabled through Grobaltech's API after the account balance and send endpoints are connected. Each send will be checked against this shop's available credits.</p>
      <button class="btn primary mt-4" disabled title="Waiting for the Grobaltech SMS API">Sending temporarily unavailable</button>
    </div>
    <p v-if="lastUpdated" class="text-xs text-slate-400">Last updated: {{ lastUpdated }}</p>
  </section>
</template>
