import * as Crypto from 'expo-crypto'
import { createCheckoutStore } from '../utils/checkoutTicket'

export const checkoutTickets = createCheckoutStore(() => Crypto.randomUUID())
