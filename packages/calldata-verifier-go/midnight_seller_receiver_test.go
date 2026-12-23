package calldataverifier

import (
	"reflect"
	"testing"

	"github.com/ethereum/go-ethereum/common"
)

func TestMidnightFillSellerReceiver(t *testing.T) {
	for _, tt := range []struct {
		name                   string
		buy, receiver, rejects bool
	}{
		{"sell with receiver", false, true, false},
		{"sell without receiver", false, false, true},
		{"buy without receiver", true, false, false},
		{"buy with receiver", true, true, false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			order := newAdapterTestOrder(t, !tt.buy)
			offer := &order.fills[0].Offer
			offer.ReceiverIfMakerIsSeller = common.Address{}
			if tt.receiver {
				offer.ReceiverIfMakerIsSeller = offer.Maker
			}
			ctx := midnightContext{
				intent: MidnightMarketIntent{CommonIntent: order.intent.CommonIntent},
				chain:  defaultSnapshot.Deployments[1],
				call:   CalldataCall{ID: "fill"},
				take:   &MidnightTakeIntent{MarketID: &order.intent.MarketID, Group: order.intent.Group},
			}
			err := ctx.fills(reflect.ValueOf(order.fills), tt.buy)
			if tt.rejects {
				requireError[*CalldataCallError](t, err, "offer_fills", &ctx.call.ID)
			} else if err != nil {
				t.Fatal(err)
			}
		})
	}
}
