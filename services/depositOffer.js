const DEPOSIT_OFFER_BONUSES = Object.freeze({ 80: 8, 160: 32 });

function depositOfferBonus(amount) {
    return DEPOSIT_OFFER_BONUSES[Number(amount)] || 0;
}

module.exports = { DEPOSIT_OFFER_BONUSES, depositOfferBonus };
